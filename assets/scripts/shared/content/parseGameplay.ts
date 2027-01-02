import { CHALLENGE_PAGES } from '@/shared/menu'
import { record, array, nonEmptyString, finite, fraction, nonNegativeFinite, positiveFinite, integer, nonNegativeInteger, positiveInteger, exact, trueFlag, named, oneOf, pair, point, range } from '@/shared/validate'
import { BASE_MOD_ID, isOwnId, isQualifiedId, isRegisteredName } from '@/shared/mod/index'
import { parseTerrain } from './levelHelpers'
import { seedGroup } from './seedGroups'
import { GRID_ITEM_SEEDS } from './gridItems'
import { withFrom } from './from'
import { jsonRoundTrip, type JsonObject } from '@/shared/protocol'
import { plantKindPhases } from './plantKinds'
import { ZOMBIE_STATES } from './zombieStates'
import { CHOOSER_PLACES, STORE_PAGE_PLACES, TOOL_KINDS, PLANT_BLINK_LAYER, PLANT_BLINK_TICKS, ZOMBIE_BODY_LAYER, ZOMBIE_CLIPS, type AchievementDefinition, type AchievementTrigger, type AlmanacZombieEntry, type AnimationClip, type AnimationDefinition, type AwardOpens, type BoardDefinition, type BoardTime, type ExplosionDefinition, type FreezeDefinition, type GameplayDefinitions, type GameplayLevels, type ItemDefinition, type LevelDefinition, type LevelRule, type LevelWave, type ModField, type PlantAnimationDefinition, type PlantDefinition, type PlantTargeting, type ProjectileDefinition, type ProjectileOverrides, type Rect, type SeedDefinition, type StoreItemDefinition, type StorePageDefinition, type StorePurchase, type Terrain, type ToolDefinition, type UnlockedEntry, type ZenGardenPlant, type ZombieDefinition, type ZombieRise } from '@/shared/content/gameplayTypes'

/** Reading the gameplay definitions and levels from content, each checked as it is read (and against the rest). */

const PROJECTILE_ATTRIBUTES: Record<keyof ProjectileOverrides, (value: unknown, name: string) => unknown> = {
    damage: positiveInteger,
    pierce: trueFlag,
    submerged: trueFlag,
    splash(value, name) {
        const { rows, width, most } = exact(value, ['rows', 'most'], name, ['width'])
        return { rows: nonNegativeInteger(rows, `${name}.rows`), ...(width === undefined ? {} : { width: positiveFinite(width, `${name}.width`) }),
            most: positiveFinite(most, `${name}.most`) }
    },
    chillTicks: positiveInteger,
    speed: positiveFinite,
    lifetimeTicks: positiveInteger,
    flightTicks: positiveInteger,
    landingOffset: finite,
    rotation: finite,
    spin: range,
    homingSpeed: positiveFinite,
    turn: positiveFinite,
}

function parseProjectileAttributes(source: Record<string, unknown>, name: string): ProjectileOverrides {
    const result: Record<string, unknown> = {}
    for (const [key, parse] of Object.entries(PROJECTILE_ATTRIBUTES)) if (source[key] !== undefined) result[key] = parse(source[key], `${name}.${key}`)
    return result
}

export function parseGameplayDefinitions(value: unknown): GameplayDefinitions {
    const source = exact(value, [
        'schemaVersion', 'economy', 'boards', 'seeds', 'plants', 'zombies',
        'projectiles', 'items', 'achievements', 'seedBank', 'flagWave', 'tools', 'store', 'storePages', 'almanac', 'zenGarden',
    ], 'gameplay definitions', ['poolMower', 'poolPreview', 'rakeItem'])
    const flagWave = exact(source.flagWave, ['zombie', 'plain', 'maxPlain'], 'gameplay definitions.flagWave')
    const poolMower = source.poolMower === undefined ? undefined : exact(source.poolMower, ['id', 'item'], 'gameplay definitions.poolMower')
    const economy = exact(source.economy, ['maxSun', 'maxMoney'], 'gameplay definitions.economy')
    const seedBank = exact(source.seedBank, ['baseSlots', 'maxSlots', 'startingSeeds'], 'gameplay definitions.seedBank')
    const zenGarden = exact(source.zenGarden, ['columns', 'capacity', 'template'], 'gameplay definitions.zenGarden')
    if (source.schemaVersion !== 2) throw new Error('gameplay definitions.schemaVersion must be 2')

    // Before the boards, which name the zombies that rise from their graves.
    const zombies = mapped(withFrom(record(source.zombies, 'zombies'), 'animation', 'zombies'), 'zombies', parseZombie)
    const definitions: GameplayDefinitions = {
        schemaVersion: 2,
        economy: { maxSun: positiveInteger(economy.maxSun, 'economy.maxSun'), maxMoney: positiveInteger(economy.maxMoney, 'economy.maxMoney') },
        boards: mapped(source.boards, 'boards', (value, name) => parseBoard(value, name, zombies)),
        seeds: mapped(source.seeds, 'seeds', parseSeed),
        plants: mapped(withFrom(record(source.plants, 'plants'), 'animation', 'plants'), 'plants', parsePlant),
        zombies,
        projectiles: mapped(source.projectiles, 'projectiles', parseProjectile),
        items: mapped(source.items, 'items', parseItem),
        achievements: mapped(source.achievements, 'achievements', parseAchievement),
        seedBank: { baseSlots: positiveInteger(seedBank.baseSlots, 'seedBank.baseSlots'), maxSlots: positiveInteger(seedBank.maxSlots, 'seedBank.maxSlots'),
            startingSeeds: qualifiedIdArray(seedBank.startingSeeds, 'seedBank.startingSeeds') },
        flagWave: { zombie: qualifiedId(flagWave.zombie, 'flagWave.zombie'), plain: qualifiedId(flagWave.plain, 'flagWave.plain'),
            maxPlain: positiveInteger(flagWave.maxPlain, 'flagWave.maxPlain') },
        ...(poolMower ? { poolMower: { id: qualifiedId(poolMower.id, 'poolMower.id'), item: qualifiedId(poolMower.item, 'poolMower.item') } } : {}),
        ...(source.poolPreview === undefined ? {} : { poolPreview: qualifiedId(source.poolPreview, 'poolPreview') }),
        ...(source.rakeItem === undefined ? {} : { rakeItem: qualifiedId(source.rakeItem, 'rakeItem') }),
        tools: mapped(source.tools, 'tools', parseTool),
        store: mapped(source.store, 'store', parseStoreItem),
        storePages: mapped(source.storePages, 'storePages', parseStorePage),
        almanac: mapped(source.almanac, 'almanac', parseAlmanacZombie),
        zenGarden: { columns: positiveInteger(zenGarden.columns, 'zenGarden.columns'), capacity: positiveInteger(zenGarden.capacity, 'zenGarden.capacity'),
            template: parseZenGardenPlant(zenGarden.template, 'zenGarden.template') },
    }
    if (definitions.seedBank.baseSlots > definitions.seedBank.maxSlots) throw new Error('seedBank.baseSlots exceeds maxSlots')
    reference(definitions.flagWave.zombie, definitions.zombies, 'flagWave.zombie')
    reference(definitions.flagWave.plain, definitions.zombies, 'flagWave.plain')
    if (definitions.poolPreview) reference(definitions.poolPreview, definitions.zombies, 'poolPreview')
    if (definitions.poolMower) {
        reference(definitions.poolMower.id, definitions.projectiles, 'poolMower.id')
        reference(definitions.poolMower.item, definitions.store, 'poolMower.item')
    }
    if (definitions.rakeItem) reference(definitions.rakeItem, definitions.store, 'rakeItem')
    for (const id of definitions.seedBank.startingSeeds) reference(id, definitions.seeds, 'seedBank.startingSeeds')
    for (const [id, board] of Object.entries(definitions.boards)) for (const [time, { skySun }] of Object.entries(board.times)) {
        if (skySun) reference(skySun, definitions.items, `boards.${id}.times.${time}.skySun`)
    }
    checkStore(definitions)
    // AlmanacDialog's zombie page: a window per zombie, each at a place of its own.
    const windows = new Map<number, string>()
    for (const [id, { place }] of Object.entries(definitions.almanac)) {
        reference(id, definitions.zombies, 'almanac key')
        const other = windows.get(place)
        if (other) throw new Error(`almanac.${other} and almanac.${id} share place ${place}`)
        windows.set(place, id)
    }

    // Each group numbers its places on its own (seedGroups): the original seeds are the chooser's grid of plants.
    const places = new Map<string, string>()
    for (const [id, seed] of Object.entries(definitions.seeds)) {
        const group = seedGroup(id, seed), place = `${group} ${seed.position}`
        if (seed.hidden && !isOwnId(BASE_MOD_ID, id)) throw new Error(`seeds.${id}.hidden: only the base game's seeds are hidden cards; a Mod's seeds are its own group`)
        if (group === BASE_MOD_ID && seed.kind !== 'plant') throw new Error(`seeds.${id} is not a plant seed; the chooser's grid only offers plants, so mark it hidden`)
        if (group === BASE_MOD_ID && seed.position >= CHOOSER_PLACES) throw new Error(`seeds.${id}.position must be below ${CHOOSER_PLACES}, in the chooser's grid`)
        const other = places.get(place)
        if (other) throw new Error(`seeds ${other} and ${id} share position ${seed.position} in their group`)
        places.set(place, id)
    }
    for (const [id, seed] of Object.entries(definitions.seeds)) {
        if (seed.kind === 'plant') reference(seed.id, definitions.plants, `seeds.${id}.id`)
        if (seed.kind === 'plant' && seed.upgrade) reference(seed.upgrade.of, definitions.plants, `seeds.${id}.upgrade.of`)
        else if (seed.kind === 'zombie') reference(seed.id, definitions.zombies, `seeds.${id}.id`)
    }
    for (const [id, plant] of Object.entries(definitions.plants)) {
        if (plant.shooter?.projectile) reference(plant.shooter.projectile, definitions.projectiles, `plants.${id}.shooter.projectile`)
        if (plant.producer) reference(plant.producer.item, definitions.items, `plants.${id}.producer.item`)
        if (plant.producer?.growth) reference(plant.producer.growth.smallItem, definitions.items, `plants.${id}.producer.growth.smallItem`)
    }
    for (const [id, { lit }] of Object.entries(definitions.projectiles)) if (lit) reference(lit, definitions.projectiles, `projectiles.${id}.lit`)
    for (const [id, zombie] of Object.entries(definitions.zombies)) {
        const lead = zombie.dance?.lead
        if (!lead) continue
        const backup = reference(lead.backup, definitions.zombies, `zombies.${id}.dance.lead.backup`)
        if (!backup.dance || backup.dance.lead) throw new Error(`zombies.${id}.dance.lead.backup must be a dancer without a lead`)
    }
    return definitions
}

export function parseGameplayLevels(
    value: unknown,
    definitions: GameplayDefinitions,
): GameplayLevels {
    const source = exact(value, ['schemaVersion', 'levels'], 'gameplay levels')
    if (source.schemaVersion !== 2) throw new Error('gameplay levels.schemaVersion must be 2')
    const levels = mapped(source.levels, 'levels', (entry, name) => parseLevel(entry, name, definitions))
    const result: GameplayLevels = { schemaVersion: 2, levels }
    for (const [id, level] of Object.entries(levels)) {
        if (level.nextLevel) reference(level.nextLevel, levels, `levels.${id}.nextLevel`)
    }
    return result
}

const UNLOCKED_ENTRIES: readonly string[] = ['almanac', 'store', 'garden'] satisfies UnlockedEntry[]

function parseBoard(value: unknown, name: string, zombies: Record<string, ZombieDefinition>): BoardDefinition {
    const source = exact(value, ['rows', 'columns', 'origin', 'cell', 'bounds', 'riseFromGrave', 'times'], name, ['terrain'])
    const times = Object.fromEntries(Object.entries(record(source.times, `${name}.times`))
        .map(([time, value]) => [time, parseBoardTime(value, `${name}.times.${time}`, zombies)]))
    if (!Object.keys(times).length) throw new Error(`${name}.times must not be empty`)
    const bounds = exact(source.bounds, ['left', 'right'], `${name}.bounds`)
    const left = finite(bounds.left, `${name}.bounds.left`), right = finite(bounds.right, `${name}.bounds.right`)
    if (left >= right) throw new Error(`${name}.bounds must be ordered`)
    const cell = exact(source.cell, ['width', 'height'], `${name}.cell`)
    const rows = positiveInteger(source.rows, `${name}.rows`), columns = positiveInteger(source.columns, `${name}.columns`)
    return {
        bounds: { left, right },
        rows,
        columns,
        origin: point(source.origin, `${name}.origin`),
        cell: {
            width: positiveFinite(cell.width, `${name}.cell.width`),
            height: positiveFinite(cell.height, `${name}.cell.height`),
        },
        terrain: source.terrain === undefined ? Array.from({ length: rows }, () => Array<Terrain>(columns).fill('land'))
            : parseTerrain(source.terrain, `${name}.terrain`, { rows, columns }),
        riseFromGrave: zombieRise(source.riseFromGrave, `${name}.riseFromGrave`),
        times,
    }
}

/** Rows of a board of `rows` (a level's activeRows): each one of them, none twice. */
function boardRows(value: unknown, name: string, rows: number): number[] {
    const list = array(value, name).map((row, index) => {
        const parsed = nonNegativeInteger(row, `${name}[${index}]`)
        if (parsed >= rows) throw new Error(`${name}[${index}] is outside the board`)
        return parsed
    })
    if (new Set(list).size !== list.length) throw new Error(`${name} must not contain duplicates`)
    return list
}

function parseBoardTime(value: unknown, name: string, zombies: Record<string, ZombieDefinition>): BoardTime {
    const source = exact(value, [], name, ['night', 'graveZombies', 'skySun'])
    if (source.night !== undefined && typeof source.night !== 'boolean') throw new Error(`${name}.night must be boolean`)
    return {
        ...(source.night === undefined ? {} : { night: source.night as boolean }),
        ...(source.graveZombies === undefined ? {} : { graveZombies: graveZombieList(source.graveZombies, `${name}.graveZombies`, zombies) }),
        ...(source.skySun === undefined ? {} : { skySun: qualifiedId(source.skySun, `${name}.skySun`) }),
    }
}

function zombieRise(value: unknown, name: string): ZombieRise {
    const source = exact(value, ['depth', 'riseTicks', 'settleTicks'], name)
    return {
        depth: finite(source.depth, `${name}.depth`),
        riseTicks: positiveInteger(source.riseTicks, `${name}.riseTicks`),
        settleTicks: nonNegativeInteger(source.settleTicks, `${name}.settleTicks`),
    }
}

/**
 * `kind` says what a seed puts down; its `id`, the plant, zombie or thing of a cell, is the seed's own ID unless given.
 * A plant seed has a `placement`, a zombie seed may have that of water or of ice, and a grid item seed's thing is one
 * of GRID_ITEM_SEEDS, with the `ticks` it lasts where that thing's seed gives them (a crater's).
 */
function parseSeed(value: unknown, name: string, seedId: string): SeedDefinition {
    const source = exact(value, ['kind', 'position', 'sunCost', 'cooldownTicks'], name, ['id', 'placement', 'needsSoil', 'needsWater', 'conveyorTaper', 'upgrade', 'initialCooldownTicks', 'hidden', 'ticks'])
    const common = {
        position: nonNegativeInteger(source.position, `${name}.position`),
        ...(source.hidden === undefined ? {} : { hidden: trueFlag(source.hidden, `${name}.hidden`) }),
        sunCost: nonNegativeInteger(source.sunCost, `${name}.sunCost`),
        cooldownTicks: nonNegativeInteger(source.cooldownTicks, `${name}.cooldownTicks`),
        ...(source.initialCooldownTicks === undefined ? {} : { initialCooldownTicks: nonNegativeInteger(source.initialCooldownTicks, `${name}.initialCooldownTicks`) }),
    }
    if (source.kind !== 'plant' && source.kind !== 'zombie' && source.kind !== 'gridItem') throw new Error(`${name}.kind must be plant, zombie or gridItem`)
    if (source.kind !== 'plant' && source.kind !== 'zombie' && source.placement !== undefined) throw new Error(`${name}.placement is for plant and zombie seeds`)
    if (source.needsSoil !== undefined && source.placement !== 'ground') throw new Error(`${name}.needsSoil is for ground plant seeds`)
    if (source.needsWater !== undefined && (source.kind !== 'plant' || source.placement !== 'water')) throw new Error(`${name}.needsWater is for water plant seeds`)
    if (source.kind !== 'gridItem' && source.ticks !== undefined) throw new Error(`${name}.ticks is for grid item seeds`)
    if (source.kind !== 'plant' && source.conveyorTaper !== undefined) throw new Error(`${name}.conveyorTaper is for plant seeds`)
    if (source.upgrade !== undefined && (source.kind !== 'plant' || source.placement !== 'ground')) throw new Error(`${name}.upgrade is for ground plant seeds`)
    const id = () => source.id === undefined ? seedId : qualifiedId(source.id, `${name}.id`)
    switch (source.kind) {
        case 'plant':
            if (source.placement !== 'ground' && source.placement !== 'grave' && source.placement !== 'water') throw new Error(`${name}.placement must be ground, grave or water`)
            return {
                ...common, kind: 'plant', id: id(), placement: source.placement,
                ...(source.needsSoil === undefined ? {} : { needsSoil: nonEmptyString(source.needsSoil, `${name}.needsSoil`) }),
                ...(source.needsWater === undefined ? {} : { needsWater: nonEmptyString(source.needsWater, `${name}.needsWater`) }),
                ...(source.conveyorTaper === undefined ? {} : { conveyorTaper: positiveInteger(source.conveyorTaper, `${name}.conveyorTaper`) }),
                ...(source.upgrade === undefined ? {} : { upgrade: (() => {
                    const upgrade = exact(source.upgrade, ['of', 'cellAdvice', 'packetAdvice', 'packetWarning'], `${name}.upgrade`)
                    return {
                        of: qualifiedId(upgrade.of, `${name}.upgrade.of`), cellAdvice: nonEmptyString(upgrade.cellAdvice, `${name}.upgrade.cellAdvice`),
                        packetAdvice: nonEmptyString(upgrade.packetAdvice, `${name}.upgrade.packetAdvice`),
                        packetWarning: nonEmptyString(upgrade.packetWarning, `${name}.upgrade.packetWarning`),
                    }
                })() }),
            }
        case 'zombie':
            return {
                ...common, kind: 'zombie', id: id(),
                ...(source.placement === undefined ? {} : { placement: oneOf(source.placement, ['water', 'ice'] as const, `${name}.placement`) }),
            }
        case 'gridItem': {
            const item = id()
            if (!Object.hasOwn(GRID_ITEM_SEEDS, item)) throw new Error(`${name}.id must be ${Object.keys(GRID_ITEM_SEEDS).join(', ')}`)
            const lasts = GRID_ITEM_SEEDS[item].ticks
            if (!lasts && source.ticks !== undefined) throw new Error(`${name}.ticks is not for ${item}`)
            return { ...common, kind: 'gridItem', id: item, ...(lasts ? { ticks: positiveInteger(source.ticks, `${name}.ticks`) } : {}) }
        }
    }
}

/**
 * A definition's fields apart from a Mod kind's, which are named by qualified IDs (ModField): each of those a JSON
 * object, which the kinds taking it check as the content is installed (PlantRegistry, ZombieRegistry).
 */
function modFields(value: unknown, name: string): [Record<string, unknown>, Record<ModField, JsonObject>] {
    const fields: Record<string, unknown> = {}, mods: Record<ModField, JsonObject> = {}
    for (const [key, field] of Object.entries(record(value, name))) {
        if (isQualifiedId(key)) mods[key as ModField] = jsonRoundTrip(record(field, `${name}.${key}`)) as JsonObject
        else fields[key] = field
    }
    return [fields, mods]
}

function parsePlant(value: unknown, name: string): PlantDefinition {
    const abilities = ['shooter', 'producer', 'fuse', 'mine', 'chomper', 'squash', 'kelp', 'spikes', 'torch', 'graveBuster'] as const
    const [fields, mods] = modFields(value, name)
    const source = exact(fields, ['maxHealth', 'body'], name, ['kind', ...abilities, 'fire', 'fright', 'mindControl', 'deathExplosion', 'bowling', 'occupiesCell', 'nocturnal', 'low', 'layer', 'inedibleTicks', 'plantingOffset', 'animation', 'unchillable', 'unfreezable'])
    if (abilities.filter(key => source[key] !== undefined).length > 1) {
        throw new Error(`${name} allows at most one of ${abilities.join(', ')}`)
    }
    const result: PlantDefinition = {
        ...mods,
        maxHealth: positiveInteger(source.maxHealth, `${name}.maxHealth`),
        body: rect(source.body, `${name}.body`),
    }
    if (source.occupiesCell !== undefined) {
        if (typeof source.occupiesCell !== 'boolean') throw new Error(`${name}.occupiesCell must be boolean`)
        result.occupiesCell = source.occupiesCell
    }
    if (source.low !== undefined) {
        if (typeof source.low !== 'boolean') throw new Error(`${name}.low must be boolean`)
        result.low = source.low
    }
    if (source.layer !== undefined) result.layer = oneOf(source.layer, ['under'] as const, `${name}.layer`)
    if (source.inedibleTicks !== undefined) result.inedibleTicks = positiveInteger(source.inedibleTicks, `${name}.inedibleTicks`)
    if (source.nocturnal !== undefined) {
        if (typeof source.nocturnal !== 'boolean') throw new Error(`${name}.nocturnal must be boolean`)
        result.nocturnal = source.nocturnal
    }
    if (source.plantingOffset !== undefined) {
        const offset = exact(source.plantingOffset, ['min', 'max'], `${name}.plantingOffset`)
        const min = point(offset.min, `${name}.plantingOffset.min`), max = point(offset.max, `${name}.plantingOffset.max`)
        if (![min.x, min.y, max.x, max.y].every(Number.isInteger) || min.x > max.x || min.y > max.y) {
            throw new Error(`${name}.plantingOffset must contain ordered integer coordinates`)
        }
        result.plantingOffset = { min, max }
    }
    if (source.kind !== undefined) result.kind = nonEmptyString(source.kind, `${name}.kind`)
    if (source.bowling !== undefined) result.bowling = parseBowling(source.bowling, `${name}.bowling`)
    if (source.animation !== undefined) result.animation = parsePlantAnimation(source.animation, `${name}.animation`)
    if (source.shooter !== undefined) {
        const block = `${name}.shooter`
        const { cadenceTicks, initialDelayTicks, windupTicks, shotsPerBurst, burstIntervalTicks, firesAt, projectile: shot, area, offset, motion, range, anchor } = exact(
            source.shooter, ['cadenceTicks', 'initialDelayTicks', 'windupTicks', 'shotsPerBurst', 'burstIntervalTicks', 'offset'], block, ['firesAt', 'motion', 'range', 'projectile', 'area', 'anchor'],
        )
        const windup = positiveInteger(windupTicks, `${block}.windupTicks`)
        const { id: projectile, ...overrides } = shot === undefined || typeof shot === 'string' ? { id: shot } : record(shot, `${block}.projectile`)
        exact(overrides, [], `${block}.projectile`, Object.keys(PROJECTILE_ATTRIBUTES))
        result.shooter = {
            ...(motion === undefined ? {} : { motion: registeredName(motion, `${block}.motion`) }),
            cadenceTicks: tickRange(cadenceTicks, `${block}.cadenceTicks`, 1),
            initialDelayTicks: tickRange(initialDelayTicks, `${block}.initialDelayTicks`, 0),
            windupTicks: windup,
            shotsPerBurst: positiveInteger(shotsPerBurst, `${block}.shotsPerBurst`),
            burstIntervalTicks: nonNegativeInteger(burstIntervalTicks, `${block}.burstIntervalTicks`),
            ...(firesAt === undefined ? {} : { firesAt: (() => {
                const counts = array(firesAt, `${block}.firesAt`).map((count, index) => positiveInteger(count, `${block}.firesAt[${index}]`))
                if (!counts.length || counts.some((count, index) => count >= windup || index > 0 && count >= counts[index - 1])) {
                    throw new Error(`${block}.firesAt must count down from below windupTicks`)
                }
                return counts
            })() }),
            ...(shot === undefined ? {} : { projectile: qualifiedId(projectile, `${block}.projectile`) }),
            ...(Object.keys(overrides).length ? { overrides: parseProjectileAttributes(overrides, `${block}.projectile`) } : {}),
            ...(area === undefined ? {} : { area: (() => {
                const source = exact(area, ['damage', 'hitsShieldAndBody'], `${block}.area`)
                if (typeof source.hitsShieldAndBody !== 'boolean') throw new Error(`${block}.area.hitsShieldAndBody must be boolean`)
                return { damage: positiveInteger(source.damage, `${block}.area.damage`), hitsShieldAndBody: source.hitsShieldAndBody }
            })() }),
            offset: point(offset, `${block}.offset`),
            ...(range === undefined ? {} : { range: positiveFinite(range, `${block}.range`) }),
        }
        if (anchor !== undefined) {
            const { layer, track } = exact(anchor, ['layer', 'track'], `${block}.anchor`)
            // The layer starts with a clip that has the track; on a clip without it the mouth is at the plant's own place.
            const start = result.animation?.clips[result.animation.layers[layer as string] ?? '']
            if (typeof track !== 'string' || !start?.tracks?.[track]) throw new Error(`${block}.anchor must name a layer of the plant's animation and a track of the clip it starts with`)
            result.shooter.anchor = { layer: layer as string, track }
        }
        if ((result.shooter.projectile === undefined) === (result.shooter.area === undefined)) throw new Error(`${block} needs exactly one of projectile and area`)
        if (motion !== undefined && result.shooter.area) throw new Error(`${block}.motion needs a projectile`)
    }
    if (source.producer) {
        const producer = exact(source.producer, ['item', 'cadenceTicks', 'initialDelayTicks'], `${name}.producer`, ['count', 'growth'])
        const delay = exact(producer.initialDelayTicks, ['min', 'max'], `${name}.producer.initialDelayTicks`)
        const min = positiveInteger(delay.min, `${name}.producer.initialDelayTicks.min`)
        const max = positiveInteger(delay.max, `${name}.producer.initialDelayTicks.max`)
        if (min > max) throw new Error(`${name}.producer.initialDelayTicks.min must not exceed max`)
        result.producer = {
            item: qualifiedId(producer.item, `${name}.producer.item`),
            ...(producer.count === undefined ? {} : { count: positiveInteger(producer.count, `${name}.producer.count`) }),
            cadenceTicks: positiveInteger(producer.cadenceTicks, `${name}.producer.cadenceTicks`),
            initialDelayTicks: { min, max },
        }
        if (producer.growth !== undefined) {
            const growth = exact(producer.growth, ['ticks', 'growingTicks', 'smallItem'], `${name}.producer.growth`)
            result.producer.growth = {
                ticks: positiveInteger(growth.ticks, `${name}.producer.growth.ticks`),
                growingTicks: positiveInteger(growth.growingTicks, `${name}.producer.growth.growingTicks`),
                smallItem: qualifiedId(growth.smallItem, `${name}.producer.growth.smallItem`),
            }
        }
    }
    if (source.graveBuster) {
        const buster = exact(source.graveBuster, ['landTicks', 'eatTicks'], `${name}.graveBuster`)
        result.graveBuster = {
            landTicks: tickRange(buster.landTicks, `${name}.graveBuster.landTicks`, 1),
            eatTicks: positiveInteger(buster.eatTicks, `${name}.graveBuster.eatTicks`),
        }
    }
    if (source.fuse) {
        const fuse = exact(source.fuse, ['ticks'], `${name}.fuse`, ['explosion', 'freeze', 'crater'])
        if ([fuse.explosion, fuse.freeze, source.fire].filter(effect => effect !== undefined).length !== 1) {
            throw new Error(`${name}.fuse needs exactly one of explosion and freeze, or the plant's fire in place of both`)
        }
        if (fuse.crater !== undefined && fuse.explosion === undefined) throw new Error(`${name}.fuse.crater is an explosion's`)
        result.fuse = {
            ticks: positiveInteger(fuse.ticks, `${name}.fuse.ticks`),
            ...(fuse.explosion === undefined ? {} : { explosion: explosion(fuse.explosion, `${name}.fuse.explosion`) }),
            ...(fuse.freeze === undefined ? {} : { freeze: freeze(fuse.freeze, `${name}.fuse.freeze`) }),
            ...(fuse.crater === undefined ? {} : {
                crater: { ticks: positiveInteger(exact(fuse.crater, ['ticks'], `${name}.fuse.crater`).ticks, `${name}.fuse.crater.ticks`) },
            }),
        }
    }
    if (source.fire !== undefined) {
        const fire = exact(source.fire, ['damage', 'iceTicks'], `${name}.fire`)
        result.fire = { damage: positiveInteger(fire.damage, `${name}.fire.damage`), iceTicks: positiveInteger(fire.iceTicks, `${name}.fire.iceTicks`) }
    }
    if (source.mine) {
        const mine = exact(source.mine, ['armingTicks', 'riseTicks', 'attack', 'targeting', 'explosion'], `${name}.mine`)
        result.mine = {
            armingTicks: positiveInteger(mine.armingTicks, `${name}.mine.armingTicks`),
            riseTicks: positiveInteger(mine.riseTicks, `${name}.mine.riseTicks`),
            attack: rect(mine.attack, `${name}.mine.attack`),
            targeting: parsePlantTargeting(mine.targeting, `${name}.mine.targeting`),
            explosion: explosion(mine.explosion, `${name}.mine.explosion`),
        }
    }
    if (source.chomper) {
        const chomper = exact(source.chomper,
            ['attack', 'targeting', 'biteDelayTicks', 'biteTicks', 'digestTicks', 'swallowTicks'], `${name}.chomper`)
        result.chomper = {
            attack: rect(chomper.attack, `${name}.chomper.attack`),
            targeting: parsePlantTargeting(chomper.targeting, `${name}.chomper.targeting`),
            biteDelayTicks: positiveInteger(chomper.biteDelayTicks, `${name}.chomper.biteDelayTicks`),
            biteTicks: positiveInteger(chomper.biteTicks, `${name}.chomper.biteTicks`),
            digestTicks: positiveInteger(chomper.digestTicks, `${name}.chomper.digestTicks`),
            swallowTicks: positiveInteger(chomper.swallowTicks, `${name}.chomper.swallowTicks`),
        }
        if (result.chomper.biteDelayTicks > result.chomper.biteTicks) {
            throw new Error(`${name}.chomper.biteDelayTicks must not exceed biteTicks`)
        }
    }
    if (source.squash) {
        const block = `${name}.squash`
        const squash = exact(source.squash, ['attack', 'damage', 'reach', 'targeting', 'lookTicks', 'crouchTicks', 'riseTicks', 'hoverTicks', 'fallTicks', 'hitTicks', 'restTicks'], block)
        result.squash = {
            attack: rect(squash.attack, `${block}.attack`),
            damage: positiveInteger(squash.damage, `${block}.damage`),
            reach: nonNegativeFinite(squash.reach, `${block}.reach`),
            targeting: parsePlantTargeting(squash.targeting, `${block}.targeting`),
            lookTicks: positiveInteger(squash.lookTicks, `${block}.lookTicks`),
            crouchTicks: positiveInteger(squash.crouchTicks, `${block}.crouchTicks`),
            riseTicks: positiveInteger(squash.riseTicks, `${block}.riseTicks`),
            hoverTicks: nonNegativeInteger(squash.hoverTicks, `${block}.hoverTicks`),
            fallTicks: positiveInteger(squash.fallTicks, `${block}.fallTicks`),
            hitTicks: positiveInteger(squash.hitTicks, `${block}.hitTicks`),
            restTicks: positiveInteger(squash.restTicks, `${block}.restTicks`),
        }
        if (result.squash.hoverTicks >= result.squash.riseTicks) throw new Error(`${block}.hoverTicks must be less than riseTicks`)
        if (result.squash.hitTicks > result.squash.fallTicks) throw new Error(`${block}.hitTicks must not exceed fallTicks`)
    }
    if (source.kelp) {
        const kelp = exact(source.kelp, ['attack', 'targeting', 'ticks', 'dragTicks', 'splashTicks'], `${name}.kelp`)
        result.kelp = {
            attack: rect(kelp.attack, `${name}.kelp.attack`),
            targeting: parsePlantTargeting(kelp.targeting, `${name}.kelp.targeting`),
            ticks: positiveInteger(kelp.ticks, `${name}.kelp.ticks`),
            dragTicks: positiveInteger(kelp.dragTicks, `${name}.kelp.dragTicks`),
            splashTicks: positiveInteger(kelp.splashTicks, `${name}.kelp.splashTicks`),
        }
        for (const key of ['dragTicks', 'splashTicks'] as const) {
            if (result.kelp[key] > result.kelp.ticks) throw new Error(`${name}.kelp.${key} must not exceed ticks`)
        }
    }
    if (source.spikes) {
        const spikes = exact(source.spikes, ['attack', 'damage', 'ticks', 'hitTicks'], `${name}.spikes`)
        result.spikes = {
            attack: rect(spikes.attack, `${name}.spikes.attack`),
            damage: positiveInteger(spikes.damage, `${name}.spikes.damage`),
            ticks: positiveInteger(spikes.ticks, `${name}.spikes.ticks`),
            hitTicks: positiveInteger(spikes.hitTicks, `${name}.spikes.hitTicks`),
        }
        if (result.spikes.hitTicks >= result.spikes.ticks) throw new Error(`${name}.spikes.hitTicks must be less than ticks`)
    }
    if (source.torch) result.torch = { attack: rect(exact(source.torch, ['attack'], `${name}.torch`).attack, `${name}.torch.attack`) }
    if (source.fright !== undefined) {
        // A fright is a shooter's ability, beside its shots; the other abilities are its own.
        if (result.producer?.growth || result.fuse || result.mine || result.chomper || result.squash || result.kelp || result.spikes || result.torch || result.graveBuster) {
            throw new Error(`${name}.fright does not go with another ability`)
        }
        const fright = exact(source.fright, ['center', 'radius', 'rowRange', 'lowerTicks', 'raiseTicks'], `${name}.fright`)
        result.fright = {
            center: point(fright.center, `${name}.fright.center`),
            radius: positiveFinite(fright.radius, `${name}.fright.radius`),
            rowRange: nonNegativeInteger(fright.rowRange, `${name}.fright.rowRange`),
            lowerTicks: positiveInteger(fright.lowerTicks, `${name}.fright.lowerTicks`),
            raiseTicks: tickRange(fright.raiseTicks, `${name}.fright.raiseTicks`, 1),
        }
    }
    if (source.mindControl !== undefined) result.mindControl = trueFlag(source.mindControl, `${name}.mindControl`)
    if (source.deathExplosion) result.deathExplosion = explosion(source.deathExplosion, `${name}.deathExplosion`)
    // Its kind keeps it from the cold at times of its own (Plant.keptFromCold, keptFromIce); here only always.
    for (const key of ['unchillable', 'unfreezable'] as const) {
        if (source[key] !== undefined) result[key] = trueFlag(source[key], `${name}.${key}`)
    }
    // What its animation names a phase of is a phase of its kind (PLANT_KIND_PHASES); a Mod's kind names its own.
    const phases = plantKindPhases(result.kind), animation = result.animation
    const named = [...Object.keys(animation?.phases ?? {}), ...animation?.blink?.phases ?? [],
        ...animation?.offBoard?.phase === undefined ? [] : [animation.offBoard.phase]]
    for (const phase of named) {
        if (phases && !phases.includes(phase)) throw new Error(`${name}.animation names a phase its kind does not have: ${phase}`)
    }
    return result
}

/** A bowling nut's rules (PlantDefinition.bowling), with Plant::UpdateBowling's own where it names none. */
function parseBowling(value: unknown, name: string): NonNullable<PlantDefinition['bowling']> {
    const source = exact(value, ['attack'], name, ['bounceSpeed', 'damage', 'helmDamage', 'shieldDamage', 'bouncedBreaks'])
    const attack = exact(source.attack, ['x', 'width'], `${name}.attack`)
    // Plant::UpdateBowling's own: mY goes 2 a tick on a slant; TakeDamage(1800), TakeHelmDamage(900), TakeShieldDamage(400).
    const or = (key: 'damage' | 'helmDamage' | 'shieldDamage', otherwise: number) => source[key] === undefined ? otherwise : positiveInteger(source[key], `${name}.${key}`)
    return {
        attack: { x: finite(attack.x, `${name}.attack.x`), width: positiveFinite(attack.width, `${name}.attack.width`) },
        bounceSpeed: source.bounceSpeed === undefined ? 2 : positiveFinite(source.bounceSpeed, `${name}.bounceSpeed`),
        damage: or('damage', 1800), helmDamage: or('helmDamage', 900), shieldDamage: or('shieldDamage', 400),
        bouncedBreaks: source.bouncedBreaks === undefined ? []
            : array(source.bouncedBreaks, `${name}.bouncedBreaks`).map((type, index) => nonEmptyString(type, `${name}.bouncedBreaks[${index}]`)),
    }
}

function explosion(value: unknown, name: string): ExplosionDefinition {
    const source = exact(value, ['offset', 'radius', 'rowRange', 'damage', 'burn'], name, ['submerged'])
    if (typeof source.burn !== 'boolean') throw new Error(`${name}.burn must be boolean`)
    return {
        offset: point(source.offset, `${name}.offset`),
        radius: positiveFinite(source.radius, `${name}.radius`),
        rowRange: nonNegativeInteger(source.rowRange, `${name}.rowRange`),
        damage: positiveInteger(source.damage, `${name}.damage`),
        burn: source.burn,
        ...(source.submerged === undefined ? {} : { submerged: trueFlag(source.submerged, `${name}.submerged`) }),
    }
}

/** `unchillable` or `unfreezable`: `true`, or the states it holds in, each once, of those it may be in. */
function coldStates<S extends string>(value: unknown, name: string, states: readonly S[]): true | S[] {
    if (value === true) return true
    const listed = array(value, name).map((state, index) => oneOf(state, states, `${name}[${index}]`))
    if (!listed.length || new Set(listed).size !== listed.length) throw new Error(`${name} must be true or distinct states`)
    return listed
}

function freeze(value: unknown, name: string): FreezeDefinition {
    const source = exact(value, ['ticks', 'coldTicks', 'chillTicks', 'damage', 'boardTicks'], name, ['waterTicks'])
    return {
        ticks: tickRange(source.ticks, `${name}.ticks`, 1),
        coldTicks: tickRange(source.coldTicks, `${name}.coldTicks`, 1),
        ...(source.waterTicks === undefined ? {} : { waterTicks: positiveInteger(source.waterTicks, `${name}.waterTicks`) }),
        chillTicks: nonNegativeInteger(source.chillTicks, `${name}.chillTicks`),
        damage: nonNegativeInteger(source.damage, `${name}.damage`),
        boardTicks: nonNegativeInteger(source.boardTicks, `${name}.boardTicks`),
    }
}

function parseZombie(value: unknown, name: string): ZombieDefinition {
    const [fields, mods] = modFields(value, name)
    const source = exact(fields, ['maxHealth', 'boardEdgeX', 'spawn', 'speedPerTick', 'body', 'attack', 'bite', 'animation', 'tongueChance', 'walk2Chance', 'wave'], name, ['kind', 'helm', 'shield', 'enrage', 'vault', 'zomboni', 'facingRightOffsetX', 'unchillable', 'unfreezable', 'fireproof', 'squash', 'scale', 'dance', 'tube', 'waterLine', 'poolProbe', 'bobsled', 'dolphin', 'offStreet', 'streetFirst'])
    const spawn = exact(source.spawn, ['minX', 'maxX', 'flagWaveOffset'], `${name}.spawn`, ['poolRows'])
    const minX = finite(spawn.minX, `${name}.spawn.minX`)
    const maxX = finite(spawn.maxX, `${name}.spawn.maxX`)
    if (!Number.isSafeInteger(minX) || !Number.isSafeInteger(maxX) || minX > maxX || maxX - minX + 1 > 0x100000000) {
        throw new Error(`${name}.spawn must have ordered safe integer bounds spanning at most 2^32 positions`)
    }
    const bite = exact(source.bite, ['damage', 'cadenceTicks'], `${name}.bite`)
    // Every zombie has its value (mZombieValue): the points a wave spends on it and its loot's odds when it dies.
    const wave = exact(source.wave, ['points', 'weight'], `${name}.wave`, ['firstWave'])
    const result: ZombieDefinition = {
        ...mods,
        maxHealth: positiveInteger(source.maxHealth, `${name}.maxHealth`),
        boardEdgeX: finite(source.boardEdgeX, `${name}.boardEdgeX`),
        spawn: { minX, maxX, flagWaveOffset: finite(spawn.flagWaveOffset, `${name}.spawn.flagWaveOffset`),
            ...(spawn.poolRows === undefined ? {} : { poolRows: spawn.poolRows === 'only' ? 'only' as const : trueFlag(spawn.poolRows, `${name}.spawn.poolRows`) }) },
        speedPerTick: speedRange(source.speedPerTick, `${name}.speedPerTick`),
        body: rect(source.body, `${name}.body`),
        attack: rect(source.attack, `${name}.attack`),
        animation: parseAnimation(exact(source.animation, ['clips', 'layers'], `${name}.animation`), `${name}.animation`),
        tongueChance: fraction(source.tongueChance, `${name}.tongueChance`),
        walk2Chance: fraction(source.walk2Chance, `${name}.walk2Chance`),
        bite: {
            damage: positiveInteger(bite.damage, `${name}.bite.damage`),
            cadenceTicks: positiveInteger(bite.cadenceTicks, `${name}.bite.cadenceTicks`),
        },
        wave: { points: positiveInteger(wave.points, `${name}.wave.points`), weight: nonNegativeInteger(wave.weight, `${name}.wave.weight`),
            ...(wave.firstWave === undefined ? {} : { firstWave: positiveInteger(wave.firstWave, `${name}.wave.firstWave`) }) },
    }
    if (source.kind !== undefined) result.kind = nonEmptyString(source.kind, `${name}.kind`)
    if (source.facingRightOffsetX !== undefined) result.facingRightOffsetX = finite(source.facingRightOffsetX, `${name}.facingRightOffsetX`)
    for (const key of ['unchillable', 'unfreezable'] as const) {
        if (source[key] !== undefined) result[key] = coldStates(source[key], `${name}.${key}`, ZOMBIE_STATES)
    }
    for (const slot of ['helm', 'shield'] as const) {
        if (source[slot] === undefined) continue
        const armor = exact(source[slot], ['type', 'health'], `${name}.${slot}`, slot === 'shield' ? ['fireproof'] : [])
        // A helm with `shield: true` is now a `shield`.
        if (typeof armor.type !== 'string' || !/^[a-z][a-z0-9_]*$/.test(armor.type)) throw new Error(`${name}.${slot}.type must be a lowercase name`)
        result[slot] = { type: armor.type, health: positiveInteger(armor.health, `${name}.${slot}.health`),
            ...(armor.fireproof === undefined ? {} : { fireproof: trueFlag(armor.fireproof, `${name}.${slot}.fireproof`) }) }
    }
    if (source.fireproof !== undefined) result.fireproof = trueFlag(source.fireproof, `${name}.fireproof`)
    if (source.offStreet !== undefined) result.offStreet = trueFlag(source.offStreet, `${name}.offStreet`)
    if (source.streetFirst !== undefined) result.streetFirst = trueFlag(source.streetFirst, `${name}.streetFirst`)
    if (source.waterLine !== undefined) {
        const line = exact(source.waterLine, ['below', 'perScale', 'eating'], `${name}.waterLine`)
        result.waterLine = { below: finite(line.below, `${name}.waterLine.below`), perScale: finite(line.perScale, `${name}.waterLine.perScale`),
            eating: finite(line.eating, `${name}.waterLine.eating`) }
    }
    if (source.poolProbe !== undefined) {
        const probe = exact(source.poolProbe, ['front', 'back'], `${name}.poolProbe`)
        result.poolProbe = { front: integer(probe.front, `${name}.poolProbe.front`), back: integer(probe.back, `${name}.poolProbe.back`) }
    }
    if (source.squash !== undefined) {
        const squash = exact(source.squash, [], `${name}.squash`, ['behind', 'margin'])
        result.squash = {
            ...(squash.behind === undefined ? {} : { behind: positiveFinite(squash.behind, `${name}.squash.behind`) }),
            ...(squash.margin === undefined ? {} : { margin: positiveFinite(squash.margin, `${name}.squash.margin`) }),
        }
    }
    if (source.zomboni !== undefined) {
        const zomboni = exact(source.zomboni, ['speed', 'failingHealth', 'runDown', 'ice', 'popped'], `${name}.zomboni`)
        const runDown = exact(zomboni.runDown, ['chewTicks', 'speedScale'], `${name}.zomboni.runDown`)
        const ice = exact(zomboni.ice, ['behind', 'leastX', 'ticks'], `${name}.zomboni.ice`)
        const speed = exact(zomboni.speed, ['fromX', 'toX', 'fast', 'slow', 'untilX'], `${name}.zomboni.speed`)
        const popped = exact(zomboni.popped, ['ticks', 'highOneIn', 'highWithinX'], `${name}.zomboni.popped`)
        result.zomboni = {
            speed: { fromX: finite(speed.fromX, `${name}.zomboni.speed.fromX`), toX: finite(speed.toX, `${name}.zomboni.speed.toX`),
                fast: positiveFinite(speed.fast, `${name}.zomboni.speed.fast`), slow: positiveFinite(speed.slow, `${name}.zomboni.speed.slow`),
                untilX: finite(speed.untilX, `${name}.zomboni.speed.untilX`) },
            failingHealth: nonNegativeInteger(zomboni.failingHealth, `${name}.zomboni.failingHealth`),
            runDown: { chewTicks: positiveInteger(runDown.chewTicks, `${name}.zomboni.runDown.chewTicks`),
                speedScale: fraction(runDown.speedScale, `${name}.zomboni.runDown.speedScale`) },
            ice: { behind: finite(ice.behind, `${name}.zomboni.ice.behind`), leastX: finite(ice.leastX, `${name}.zomboni.ice.leastX`),
                ticks: positiveInteger(ice.ticks, `${name}.zomboni.ice.ticks`) },
            popped: { ticks: positiveInteger(popped.ticks, `${name}.zomboni.popped.ticks`), highOneIn: positiveInteger(popped.highOneIn, `${name}.zomboni.popped.highOneIn`),
                highWithinX: finite(popped.highWithinX, `${name}.zomboni.popped.highWithinX`) },
        }
        if (result.zomboni.speed.fromX === result.zomboni.speed.toX) throw new Error(`${name}.zomboni.speed.fromX and toX must differ`)
    }
    if (source.bobsled !== undefined) {
        const at = `${name}.bobsled`, bobsled = exact(source.bobsled, ['speed', 'spacing', 'pushTicks', 'crashTicks', 'places', 'rideAltitude', 'sled', 'ice', 'withoutIce'], at)
        const sled = exact(bobsled.sled, ['body', 'poolProbe', 'splashBack'], `${at}.sled`), probe = exact(sled.poolProbe, ['front', 'back'], `${at}.sled.poolProbe`)
        const ice = exact(bobsled.ice, ['keepTicks', 'inset', 'damage', 'waveX'], `${at}.ice`), without = exact(bobsled.withoutIce, ['zombie', 'count'], `${at}.withoutIce`)
        const places = array(bobsled.places, `${at}.places`).map((place, index) => {
            const own = exact(place, ['altitude', 'jumpFrom'], `${at}.places[${index}]`)
            return { altitude: finite(own.altitude, `${at}.places[${index}].altitude`), jumpFrom: finite(own.jumpFrom, `${at}.places[${index}].jumpFrom`) }
        })
        if (!places.length) throw new Error(`${at}.places must not be empty`)
        // The leader wears the sled as its helm.
        if (!result.helm) throw new Error(`${at} requires a helm`)
        result.bobsled = {
            speed: positiveFinite(bobsled.speed, `${at}.speed`), spacing: finite(bobsled.spacing, `${at}.spacing`),
            pushTicks: positiveInteger(bobsled.pushTicks, `${at}.pushTicks`), crashTicks: positiveInteger(bobsled.crashTicks, `${at}.crashTicks`),
            places, rideAltitude: finite(bobsled.rideAltitude, `${at}.rideAltitude`),
            sled: {
                body: rect(sled.body, `${at}.sled.body`), splashBack: finite(sled.splashBack, `${at}.sled.splashBack`),
                poolProbe: { front: integer(probe.front, `${at}.sled.poolProbe.front`), back: integer(probe.back, `${at}.sled.poolProbe.back`) },
            },
            ice: {
                keepTicks: positiveInteger(ice.keepTicks, `${at}.ice.keepTicks`), inset: finite(ice.inset, `${at}.ice.inset`),
                damage: positiveInteger(ice.damage, `${at}.ice.damage`), waveX: finite(ice.waveX, `${at}.ice.waveX`),
            },
            withoutIce: { zombie: qualifiedId(without.zombie, `${at}.withoutIce.zombie`), count: positiveInteger(without.count, `${at}.withoutIce.count`) },
        }
    }
    if (source.dolphin !== undefined) {
        const at = `${name}.dolphin`, dolphin = exact(source.dolphin, ['rideSpeedPerTick', 'rideAttack', 'jumpAttack', 'swimAttack', 'swimBody'], at)
        result.dolphin = {
            rideSpeedPerTick: speedRange(dolphin.rideSpeedPerTick, `${at}.rideSpeedPerTick`),
            rideAttack: rect(dolphin.rideAttack, `${at}.rideAttack`), jumpAttack: rect(dolphin.jumpAttack, `${at}.jumpAttack`),
            swimAttack: rect(dolphin.swimAttack, `${at}.swimAttack`), swimBody: rect(dolphin.swimBody, `${at}.swimBody`),
        }
    }
    if (source.enrage !== undefined) {
        const enrage = exact(source.enrage, ['pauseTicks', 'speedPerTick'], `${name}.enrage`)
        if (!result.shield) throw new Error(`${name}.enrage requires a shield`)
        result.enrage = { pauseTicks: positiveInteger(enrage.pauseTicks, `${name}.enrage.pauseTicks`),
            speedPerTick: speedRange(enrage.speedPerTick, `${name}.enrage.speedPerTick`) }
    }
    if (source.vault !== undefined) {
        const vault = exact(source.vault,
            ['runSpeedPerTick', 'attack', 'airborneAttack', 'landedAttack', 'landingOffset'], `${name}.vault`,
            ['bowlingAttack', 'water'])
        const water = vault.water === undefined ? undefined : exact(vault.water, ['leaves', 'lands'], `${name}.vault.water`)
        const [leaves, lands] = water ? ([water.leaves, water.lands]).map((value, index) => fraction(value, `${name}.vault.water.${index ? 'lands' : 'leaves'}`)) : []
        if (water && leaves > lands) throw new Error(`${name}.vault.water.leaves must not be past its lands`)
        result.vault = {
            runSpeedPerTick: speedRange(vault.runSpeedPerTick, `${name}.vault.runSpeedPerTick`),
            attack: rect(vault.attack, `${name}.vault.attack`),
            ...vault.bowlingAttack === undefined ? {} : { bowlingAttack: rect(vault.bowlingAttack, `${name}.vault.bowlingAttack`) },
            airborneAttack: rect(vault.airborneAttack, `${name}.vault.airborneAttack`),
            landedAttack: rect(vault.landedAttack, `${name}.vault.landedAttack`),
            landingOffset: finite(vault.landingOffset, `${name}.vault.landingOffset`),
            ...water ? { water: { leaves, lands } } : {},
        }
    }
    if (source.scale !== undefined) result.scale = positiveFinite(source.scale, `${name}.scale`)
    if (source.tube !== undefined) result.tube = trueFlag(source.tube, `${name}.tube`)
    if (source.dance !== undefined) {
        const dance = exact(source.dance, [], `${name}.dance`, ['lead', 'rise'])
        if (result.vault || result.enrage) throw new Error(`${name}.dance cannot go with vault or enrage`)
        result.dance = dance.rise === undefined ? {} : { rise: zombieRise(dance.rise, `${name}.dance.rise`) }
        if (dance.lead !== undefined) {
            const lead = exact(dance.lead, ['moonwalkTicks', 'backup', 'troupe', 'holdTicks', 'summonTicks', 'summonBeforeX', 'riseTicks'], `${name}.dance.lead`)
            const troupe = array(lead.troupe, `${name}.dance.lead.troupe`).map((place, index) => {
                const at = exact(place, ['row', 'x'], `${name}.dance.lead.troupe[${index}]`)
                return { row: integer(at.row, `${name}.dance.lead.troupe[${index}].row`), x: finite(at.x, `${name}.dance.lead.troupe[${index}].x`) }
            })
            if (!troupe.length) throw new Error(`${name}.dance.lead.troupe must not be empty`)
            result.dance.lead = {
                moonwalkTicks: tickRange(lead.moonwalkTicks, `${name}.dance.lead.moonwalkTicks`, 1),
                backup: qualifiedId(lead.backup, `${name}.dance.lead.backup`),
                troupe,
                holdTicks: positiveInteger(lead.holdTicks, `${name}.dance.lead.holdTicks`),
                summonTicks: positiveInteger(lead.summonTicks, `${name}.dance.lead.summonTicks`),
                summonBeforeX: finite(lead.summonBeforeX, `${name}.dance.lead.summonBeforeX`),
                riseTicks: positiveInteger(lead.riseTicks, `${name}.dance.lead.riseTicks`),
            }
        }
    }
    // The clips the server has it play: those every zombie comes to, and those of what this one does.
    const { clips, layers } = result.animation, clip = ZOMBIE_CLIPS
    const needs = (id: string, what: (clip: AnimationClip) => unknown, why: string) => {
        if (!clips[id] || !what(clips[id])) throw new Error(`${name}.animation.clips.${id} must be a clip that ${why}`)
    }
    // Its body first, walking; over it what it carries, on its own clips (a flag, a balloon's propeller).
    if (Object.keys(layers)[0] !== ZOMBIE_BODY_LAYER || layers[ZOMBIE_BODY_LAYER] !== clip.walk) throw new Error(`${name}.animation.layers must start with ${ZOMBIE_BODY_LAYER}: ${clip.walk}`)
    for (const [layer, carried] of Object.entries(layers)) if (layer !== ZOMBIE_BODY_LAYER && carried === null) throw new Error(`${name}.animation.layers.${layer} must start a clip`)
    // One that drives goes at a speed of its own on its walk, and bites nothing.
    if (result.zomboni) needs(clip.walk, driven => driven.fps && !driven.ground, 'has fps, without a ground')
    else {
        for (const id of [clip.walk, ...(result.walk2Chance > 0 ? [clip.walk2] : []), ...(result.vault ? [clip.run] : [])]) needs(id, walked => walked.ground && !walked.fps, 'walks on its ground at its speed, without fps')
        needs(clip.eat, eaten => eaten.fps && eaten.marks, 'has fps and marks its bites')
    }
    // Whether it needs one to fall on is its kind's to say (Zombie.validate): any but one that never falls on land.
    for (const id of [clip.death, clip.death2, clip.superLongDeath]) {
        if (clips[id]) needs(id, death => death.fps && death.hold && death.marks?.length === 1, 'is held, has fps and marks its fall')
    }
    // In water it swims, if it can (Zombie::StartWalkAnim's anim_swim), and dies down into it, with no fall to mark.
    if (clips[clip.swim]) needs(clip.swim, swum => swum.ground && !swum.fps, 'swims on its ground at its speed, without fps')
    if (result.tube && !clips[clip.swim]) throw new Error(`${name}.tube needs a swim`)
    if (clips[clip.waterDeath]) needs(clip.waterDeath, death => death.fps && death.hold && !death.marks, 'is held and has fps, without marks')
    for (const id of [...(result.vault ? [clip.jump] : []), ...(result.enrage ? [clip.gasp] : [])]) needs(id, once => once.fps && once.hold, 'is held and has fps')
    for (const id of [clip.standing, clip.standing2]) if (clips[id]) needs(id, standing => standing.fps, 'has fps')
    if (result.dance) needs(clip.raise, raised => raised.fps && !raised.ground, 'has fps, without a ground')
    if (result.dance?.lead) {
        // It moonwalks back over its ground (counted the way it goes) at its own pace, and holds its snap.
        needs(clip.moonwalk, walked => walked.ground && walked.fps, 'goes back over its ground at its fps')
        needs(clip.point, point => point.fps && point.hold, 'is held and has fps')
    }
    return result
}

/** An animation's clips and layers; what else it has is its kind's to read. */
function parseAnimation(source: Record<string, unknown>, name: string): AnimationDefinition {
    const clips = named(source.clips, `${name}.clips`, (entry, clipName): AnimationClip => {
        const clip = exact(entry, ['frames'], clipName, ['fps', 'sync', 'fit', 'chewed', 'next', 'once', 'hold', 'start', 'tracks', 'ground', 'marks'])
        const frames = positiveInteger(clip.frames, `${clipName}.frames`)
        // One pace: its own, another layer's or its ground's; or it fits, with a pace of its own only for where nothing is to fit.
        // A clip of its own pace may have a ground too, for what it rolls along (a bowled nut).
        if (clip.fit ? clip.sync !== undefined || clip.ground !== undefined
            : clip.sync !== undefined ? clip.fps !== undefined || clip.ground !== undefined
            : clip.fps === undefined && clip.ground === undefined) throw new Error(`${clipName} needs exactly one of fps, sync and ground (fps may have a ground), or fit`)
        if (clip.chewed !== undefined && clip.fps === undefined) throw new Error(`${clipName}.chewed needs fps`)
        const ground = clip.ground === undefined ? undefined : groundTrack(clip.ground, `${clipName}.ground`)
        if (ground && ground.length !== frames) throw new Error(`${clipName}.ground must have a place for each of the clip's ${frames} frames`)
        const marks = clip.marks === undefined ? undefined : array(clip.marks, `${clipName}.marks`).map((mark, index) => fraction(mark, `${clipName}.marks[${index}]`))
        if (marks && !marks.length) throw new Error(`${clipName}.marks must not be empty`)
        for (const key of ['once', 'hold', 'fit', 'chewed']) if (clip[key] !== undefined && clip[key] !== true) throw new Error(`${clipName}.${key} must be true`)
        if ([clip.next, clip.once, clip.hold].filter(end => end !== undefined).length > 1) throw new Error(`${clipName} allows at most one of next, once and hold`)
        const from = clip.start === undefined ? undefined : array(clip.start, `${clipName}.start`).map((part, index) => fraction(part, `${clipName}.start[${index}]`))
        if (from && (from.length !== 2 || from[0] > from[1])) throw new Error(`${clipName}.start must be [min, max]`)
        const fps = clip.fps === undefined ? undefined : (Array.isArray(clip.fps) ? clip.fps : [clip.fps, clip.fps])
            .map((rate, index) => positiveFinite(rate, `${clipName}.fps[${index}]`))
        if (fps && (fps.length !== 2 || fps[0] > fps[1])) throw new Error(`${clipName}.fps must be a rate or [min, max]`)
        return {
            frames,
            ...(fps ? { fps: { min: fps[0], max: fps[1] } } : {}),
            ...(clip.sync === undefined ? {} : { sync: nonEmptyString(clip.sync, `${clipName}.sync`) }),
            ...(clip.fit ? { fit: true as const } : {}),
            ...(clip.chewed ? { chewed: true as const } : {}),
            ...(clip.next === undefined ? {} : { next: nonEmptyString(clip.next, `${clipName}.next`) }),
            ...(clip.once ? { once: true as const } : {}),
            ...(clip.hold ? { hold: true as const } : {}),
            ...(from ? { start: { min: from[0], max: from[1] } } : {}),
            ...(ground ? { ground } : {}),
            ...(marks ? { marks } : {}),
            ...(clip.tracks === undefined ? {} : { tracks: named(clip.tracks, `${clipName}.tracks`, (track, trackName) => {
                const points = array(track, trackName).map((entry, index) => {
                    const [x, y] = pair(entry, `${trackName}[${index}]`)
                    return { x, y }
                })
                if (points.length !== frames) throw new Error(`${trackName} must have a point for each of the clip's ${frames} frames`)
                return points
            }) }),
        }
    })
    const clipOf = (entry: unknown, entryName: string): string => {
        if (typeof entry !== 'string' || !clips[entry]) throw new Error(`${entryName} must be one of the animation's clips`)
        return entry
    }
    const layers = named(source.layers, `${name}.layers`, (entry, entryName) => entry === null ? null : clipOf(entry, entryName))
    if (!Object.keys(layers).length) throw new Error(`${name}.layers must not be empty`)
    for (const [id, clip] of Object.entries(clips)) {
        if (clip.next !== undefined) clipOf(clip.next, `${name}.clips.${id}.next`)
        if (clip.sync !== undefined && !Object.hasOwn(layers, clip.sync)) throw new Error(`${name}.clips.${id}.sync must be one of the animation's layers`)
    }
    return { clips, layers }
}

function parsePlantAnimation(value: unknown, name: string): PlantAnimationDefinition {
    const source = exact(value, ['clips', 'layers'], name, ['fire', 'blink', 'phases', 'asleep', 'offBoard'])
    const result: PlantAnimationDefinition = parseAnimation(source, name), { clips, layers } = result
    const clipOf = (entry: unknown, entryName: string): string => {
        if (typeof entry !== 'string' || !clips[entry]) throw new Error(`${entryName} must be one of the animation's clips`)
        return entry
    }
    /** What some layers play: `{layer: clip}`. */
    const playing = (entry: unknown, entryName: string): Record<string, string> => {
        const result = named(entry, entryName, clipOf)
        for (const layer of Object.keys(result)) if (!Object.hasOwn(layers, layer)) throw new Error(`${entryName}.${layer} must be one of the animation's layers`)
        return result
    }
    if (source.fire !== undefined) result.fire = playing(source.fire, `${name}.fire`)
    if (source.asleep !== undefined) result.asleep = playing(source.asleep, `${name}.asleep`)
    // Its phases are its kind's (parsePlant checks them).
    if (source.phases !== undefined) result.phases = named(source.phases, `${name}.phases`, playing)
    if (source.offBoard !== undefined) {
        const offBoard = exact(source.offBoard, [], `${name}.offBoard`, ['phase', 'layers'])
        if (offBoard.phase === undefined && offBoard.layers === undefined) throw new Error(`${name}.offBoard must have a phase or layers`)
        const shown = offBoard.layers === undefined ? undefined
            : named(offBoard.layers, `${name}.offBoard.layers`, (entry, entryName) => entry === null ? null : clipOf(entry, entryName))
        for (const layer of Object.keys(shown ?? {})) if (!Object.hasOwn(layers, layer)) throw new Error(`${name}.offBoard.layers.${layer} must be one of the animation's layers`)
        result.offBoard = {
            ...(offBoard.phase === undefined ? {} : { phase: nonEmptyString(offBoard.phase, `${name}.offBoard.phase`) }),
            ...(shown ? { layers: shown } : {}),
        }
    }
    if (source.blink !== undefined) {
        const blink = exact(source.blink, ['clip'], `${name}.blink`, ['ticks', 'phases', 'first'])
        const blinks = typeof blink.clip === 'string' ? { [blink.clip]: 1 }
            : named(blink.clip, `${name}.blink.clip`, (weight, entryName) => positiveInteger(weight, entryName))
        if (!Object.keys(blinks).length) throw new Error(`${name}.blink.clip must not be empty`)
        for (const clip of Object.keys(blinks)) if (!clips[clipOf(clip, `${name}.blink.clip`)].once) throw new Error(`${name}.blink.clip must be played once: ${clip}`)
        if (Object.hasOwn(layers, PLANT_BLINK_LAYER)) throw new Error(`${name}.layers must leave ${PLANT_BLINK_LAYER} to the blink`)
        result.blink = {
            clips: blinks, ticks: blink.ticks === undefined ? PLANT_BLINK_TICKS : tickRange(blink.ticks, `${name}.blink.ticks`, 1),
            ...(blink.phases === undefined ? {} : { phases: array(blink.phases, `${name}.blink.phases`).map((phase, index) => nonEmptyString(phase, `${name}.blink.phases[${index}]`)) }),
            ...(blink.first === undefined ? {} : { first: tickRange(blink.first, `${name}.blink.first`, 1) }),
        }
    }
    return result
}

function parsePlantTargeting(value: unknown, name: string): PlantTargeting {
    const source = exact(value, ['eatingExtraRange'], name, ['insetKey', 'plantReach', 'submerged'])
    return {
        eatingExtraRange: nonNegativeFinite(source.eatingExtraRange, `${name}.eatingExtraRange`),
        ...(source.insetKey === undefined ? {} : { insetKey: qualifiedId(source.insetKey, `${name}.insetKey`) }),
        ...(source.plantReach === undefined ? {} : { plantReach: nonNegativeFinite(source.plantReach, `${name}.plantReach`) }),
        ...(source.submerged === undefined ? {} : { submerged: trueFlag(source.submerged, `${name}.submerged`) }),
    }
}

function speedRange(value: unknown, name: string): { min: number; max: number } {
    const speed = exact(value, ['min', 'max'], name)
    const min = nonNegativeFinite(speed.min, `${name}.min`)
    const max = nonNegativeFinite(speed.max, `${name}.max`)
    if (min > max) throw new Error(`${name}.min must not exceed max`)
    return { min, max }
}

function tickRange(value: unknown, name: string, minimum: number): { min: number; max: number } {
    const source = exact(value, ['min', 'max'], name)
    const min = nonNegativeInteger(source.min, `${name}.min`)
    const max = nonNegativeInteger(source.max, `${name}.max`)
    if (min < minimum || min > max) throw new Error(`${name} must satisfy ${minimum} <= min <= max`)
    return { min, max }
}

function groundTrack(value: unknown, name: string): number[] {
    const ground = array(value, name).map((x, index) => finite(x, `${name}[${index}]`))
    if (ground.length < 2 || ground[ground.length - 1] <= ground[0]) {
        throw new Error(`${name} must move forward over at least two frames`)
    }
    return ground
}

export function parseProjectile(value: unknown, name: string): ProjectileDefinition {
    // What its kind takes is the kind's to say (ProjectileRegistry.validate).
    const source = exact(value, ['hitbox'], name, ['kind', 'lit', ...Object.keys(PROJECTILE_ATTRIBUTES)])
    return { ...(source.kind === undefined ? {} : { kind: nonEmptyString(source.kind, `${name}.kind`) }), hitbox: rect(source.hitbox, `${name}.hitbox`),
        ...parseProjectileAttributes(source, name), ...(source.lit === undefined ? {} : { lit: qualifiedId(source.lit, `${name}.lit`) }) }
}

function parseItem(value: unknown, name: string): ItemDefinition {
    const source = exact(value, ['value', 'width', 'height'], name, ['kind', 'scale', 'lifetimeTicks', 'clickPadding', 'clickOffsetY', 'unlocks', 'advice'])
    if (source.kind !== undefined && source.kind !== 'sun' && source.kind !== 'money' && source.kind !== 'unlock') throw new Error(`${name}.kind must be sun, money or unlock`)
    // An unlock is worth nothing: it has a mode and its advice instead.
    const unlock = source.kind === 'unlock'
    if ((source.unlocks !== undefined || source.advice !== undefined) !== unlock || unlock && (source.unlocks === undefined || source.advice === undefined)) {
        throw new Error(`${name} has unlocks and advice if and only if it is an unlock`)
    }
    return {
        ...(source.kind === undefined ? {} : { kind: source.kind as 'sun' | 'money' | 'unlock' }),
        ...(unlock ? { unlocks: oneOf(source.unlocks, CHALLENGE_PAGES, `${name}.unlocks`), advice: nonEmptyString(source.advice, `${name}.advice`) } : {}),
        ...(source.lifetimeTicks === undefined ? {} : { lifetimeTicks: positiveInteger(source.lifetimeTicks, `${name}.lifetimeTicks`) }),
        value: (unlock ? nonNegativeInteger : positiveInteger)(source.value, `${name}.value`),
        width: positiveFinite(source.width, `${name}.width`),
        height: positiveFinite(source.height, `${name}.height`),
        ...(source.scale === undefined ? {} : { scale: positiveFinite(source.scale, `${name}.scale`) }),
        ...(source.clickPadding === undefined ? {} : { clickPadding: nonNegativeFinite(source.clickPadding, `${name}.clickPadding`) }),
        ...(source.clickOffsetY === undefined ? {} : { clickOffsetY: finite(source.clickOffsetY, `${name}.clickOffsetY`) }),
    }
}

function parseAchievement(value: unknown, name: string): AchievementDefinition {
    const source = exact(value, ['titleKey', 'descriptionKey', 'icon'], name, ['trigger'])
    const icon = exact(source.icon, ['sprite', 'index'], `${name}.icon`)
    let trigger: AchievementTrigger | undefined
    if (source.trigger !== undefined) {
        const { kind, ...settings } = record(source.trigger, `${name}.trigger`)
        trigger = { kind: registeredName(kind, `${name}.trigger.kind`), settings: jsonRoundTrip(settings) as JsonObject }
    }
    return {
        titleKey: nonEmptyString(source.titleKey, `${name}.titleKey`),
        descriptionKey: nonEmptyString(source.descriptionKey, `${name}.descriptionKey`),
        icon: { sprite: qualifiedId(icon.sprite, `${name}.icon.sprite`), index: nonNegativeInteger(icon.index, `${name}.icon.index`) },
        ...(trigger ? { trigger } : {}),
    }
}

function parseTool(value: unknown, name: string): ToolDefinition {
    const source = exact(value, ['kind'], name)
    return { kind: oneOf(source.kind, TOOL_KINDS, `${name}.kind`) }
}

/** A store page or item shows from adventure level `level`, or with `completed` only after the adventure, never both. */
function storeVisibility(source: Record<string, unknown>, name: string): Pick<StorePageDefinition, 'level' | 'completed'> {
    if (source.level !== undefined && source.completed !== undefined) throw new Error(`${name} allows at most one of level and completed`)
    return {
        ...(source.level === undefined ? {} : { level: positiveInteger(source.level, `${name}.level`) }),
        ...(source.completed === undefined ? {} : { completed: trueFlag(source.completed, `${name}.completed`) }),
    }
}

function parseStorePage(value: unknown, name: string): StorePageDefinition {
    return storeVisibility(exact(value, [], name, ['level', 'completed']), name)
}

function parseStoreItem(value: unknown, name: string): StoreItemDefinition {
    const source = exact(value, ['page', 'place', 'purchase'], name,
        ['cost', 'prices', 'message', 'messages', 'level', 'completed', 'requires', 'effect', 'unlockChallenge'])
    // A price and Dave's line each come once, or by the number bought (StoreScreen::GetItemCost, the upgrade's lines).
    for (const [one, tiers] of [['cost', 'prices'], ['message', 'messages']]) {
        if ((source[one] === undefined) === (source[tiers] === undefined)) throw new Error(`${name} needs exactly one of ${one} and ${tiers}`)
    }
    const tiers = (key: string, parse: (value: unknown, name: string) => number) => {
        const values = array(source[key], `${name}.${key}`).map((entry, index) => parse(entry, `${name}.${key}[${index}]`))
        if (!values.length) throw new Error(`${name}.${key} must not be empty`)
        return values
    }
    const item: StoreItemDefinition = {
        page: qualifiedId(source.page, `${name}.page`),
        place: nonNegativeInteger(source.place, `${name}.place`),
        ...(source.cost === undefined ? {} : { cost: nonNegativeInteger(source.cost, `${name}.cost`) }),
        ...(source.prices === undefined ? {} : { prices: tiers('prices', nonNegativeInteger) }),
        ...(source.message === undefined ? {} : { message: nonNegativeInteger(source.message, `${name}.message`) }),
        ...(source.messages === undefined ? {} : { messages: tiers('messages', nonNegativeInteger) }),
        ...storeVisibility(source, name),
        purchase: parseStorePurchase(source.purchase, `${name}.purchase`),
        ...(source.effect === undefined ? {} : { effect: oneOf(source.effect, ['seedSlots', 'tree'] as const, `${name}.effect`) }),
    }
    if (item.place >= STORE_PAGE_PLACES) throw new Error(`${name}.place must be below ${STORE_PAGE_PLACES}, on its page`)
    if (source.requires !== undefined) {
        const requires = exact(source.requires, [], `${name}.requires`, ['anyPurchases', 'allPurchases', 'minimumStored', 'finishedAdventure'])
        item.requires = {
            ...(requires.anyPurchases === undefined ? {} : { anyPurchases: qualifiedIdArray(requires.anyPurchases, `${name}.requires.anyPurchases`) }),
            ...(requires.allPurchases === undefined ? {} : { allPurchases: qualifiedIdArray(requires.allPurchases, `${name}.requires.allPurchases`) }),
            ...(requires.minimumStored === undefined ? {} : { minimumStored: nonNegativeInteger(requires.minimumStored, `${name}.requires.minimumStored`) }),
            ...(requires.finishedAdventure === undefined ? {} : { finishedAdventure: trueFlag(requires.finishedAdventure, `${name}.requires.finishedAdventure`) }),
        }
    }
    if (source.unlockChallenge !== undefined) {
        const unlock = exact(source.unlockChallenge, ['index', 'value'], `${name}.unlockChallenge`)
        item.unlockChallenge = { index: nonNegativeInteger(unlock.index, `${name}.unlockChallenge.index`), value: integer(unlock.value, `${name}.unlockChallenge.value`) }
    }
    return item
}

function parseStorePurchase(value: unknown, name: string): StorePurchase {
    const { kind } = record(value, name)
    switch (kind) {
        case 'set': return { kind, value: positiveInteger(exact(value, ['kind', 'value'], name).value, `${name}.value`) }
        case 'count': {
            const source = exact(value, ['kind', 'amount', 'limit'], name)
            return { kind, amount: positiveInteger(source.amount, `${name}.amount`), limit: nonNegativeInteger(source.limit, `${name}.limit`) }
        }
        case 'stock': {
            const source = exact(value, ['kind', 'minimum', 'amount', 'limit'], name)
            return { kind, minimum: nonNegativeInteger(source.minimum, `${name}.minimum`), amount: positiveInteger(source.amount, `${name}.amount`),
                limit: nonNegativeInteger(source.limit, `${name}.limit`) }
        }
        case 'timestamp': case 'plant': exact(value, ['kind'], name); return { kind }
        // The seed need not be installed: the store sells the upgrade plants before they are (they stay hidden till then).
        case 'seed': return { kind, id: qualifiedId(exact(value, ['kind', 'id'], name).id, `${name}.id`) }
        default: throw new Error(`${name}.kind must be set, count, stock, timestamp, plant or seed`)
    }
}

/** Each item at a place of its own on an installed page; what it requires is sold too; one seed-slot upgrade (Dave offers it). */
function checkStore(definitions: GameplayDefinitions): void {
    const places = new Map<string, string>()
    for (const [id, item] of Object.entries(definitions.store)) {
        reference(item.page, definitions.storePages, `store.${id}.page`)
        const place = `${item.page} ${item.place}`, other = places.get(place)
        if (other) throw new Error(`store.${other} and store.${id} share place ${item.place} of ${item.page}`)
        places.set(place, id)
        for (const key of ['anyPurchases', 'allPurchases'] as const) {
            item.requires?.[key]?.forEach((required, index) => reference(required, definitions.store, `store.${id}.requires.${key}[${index}]`))
        }
    }
    if (Object.values(definitions.store).filter(item => item.effect === 'seedSlots').length !== 1) {
        throw new Error('store needs exactly one item with the seedSlots effect, the seed-slot upgrade')
    }
}

function parseAlmanacZombie(value: unknown, name: string): AlmanacZombieEntry {
    const source = exact(value, ['place', 'startingLevel'], name, ['spawnedOnly', 'afterAdventure'])
    return {
        place: nonNegativeInteger(source.place, `${name}.place`),
        startingLevel: positiveInteger(source.startingLevel, `${name}.startingLevel`),
        ...(source.spawnedOnly === undefined ? {} : { spawnedOnly: trueFlag(source.spawnedOnly, `${name}.spawnedOnly`) }),
        ...(source.afterAdventure === undefined ? {} : { afterAdventure: trueFlag(source.afterAdventure, `${name}.afterAdventure`) }),
    }
}

function parseZenGardenPlant(value: unknown, name: string): ZenGardenPlant {
    const source = exact(value, ['plant', 'whichZenGarden', 'facing', 'lastWateredTime', 'drawVariation', 'plantAge', 'timesFed',
        'feedingsPerGrow', 'plantNeed', 'lastNeedFulfilledTime', 'lastFertilizedTime', 'lastChocolateTime'], name)
    const word = (key: string) => nonEmptyString(source[key], `${name}.${key}`)
    const time = (key: string) => nonNegativeFinite(source[key], `${name}.${key}`)
    return {
        plant: qualifiedId(source.plant, `${name}.plant`), whichZenGarden: word('whichZenGarden'),
        facing: oneOf(source.facing, ['left', 'right'] as const, `${name}.facing`), lastWateredTime: time('lastWateredTime'),
        drawVariation: word('drawVariation'), plantAge: word('plantAge'),
        timesFed: nonNegativeInteger(source.timesFed, `${name}.timesFed`), feedingsPerGrow: positiveInteger(source.feedingsPerGrow, `${name}.feedingsPerGrow`),
        plantNeed: word('plantNeed'), lastNeedFulfilledTime: time('lastNeedFulfilledTime'), lastFertilizedTime: time('lastFertilizedTime'),
        lastChocolateTime: time('lastChocolateTime'),
    }
}

function parseLevelWaves(value: unknown[], name: string, definitions: GameplayDefinitions): LevelWave[] {
    if (value.length === 0) throw new Error(`${name}.waves must not be empty`)
    return value.map((wave, waveIndex) => {
        const waveName = `${name}.waves[${waveIndex}]`
        const record = exact(wave, ['zombies'], waveName, ['flagWave', 'points'])
        if (record.flagWave !== undefined && typeof record.flagWave !== 'boolean') throw new Error(`${waveName}.flagWave must be boolean`)
        const zombies = qualifiedIdArray(record.zombies, `${waveName}.zombies`)
        zombies.forEach((id, index) => reference(id, definitions.zombies, `${waveName}.zombies[${index}]`))
        return { zombies, ...(record.flagWave === undefined ? {} : { flagWave: record.flagWave as boolean }),
            ...(record.points === undefined ? {} : { points: positiveInteger(record.points, `${waveName}.points`) }) }
    })
}

function parseLevelRule(value: unknown, name: string): LevelRule {
    const { kind, count, ...settings } = record(value, name)
    return { kind: registeredName(kind, `${name}.kind`), count: positiveInteger(count, `${name}.count`), settings: jsonRoundTrip(settings) as JsonObject }
}

/** An entry is a zombie id taking its wave fields, or {id, ...} overriding some of them. */
function parseZombiePool(value: unknown, name: string, definitions: GameplayDefinitions): NonNullable<LevelDefinition['zombiePool']> {
    return array(value, `${name}.zombiePool`).map((value, index) => {
        const entryName = `${name}.zombiePool[${index}]`
        const entry = typeof value === 'string' ? { id: value } as Record<string, unknown> : exact(value, ['id'], entryName, ['points', 'weight', 'firstWave'])
        const id = qualifiedId(entry.id, `${entryName}.id`)
        const wave = reference(id, definitions.zombies, `${entryName}.id`).wave
        const points = entry.points ?? wave.points, weight = entry.weight ?? wave.weight, firstWave = entry.firstWave ?? wave.firstWave
        return { id, points: positiveInteger(points, `${entryName}.points`), weight: nonNegativeInteger(weight, `${entryName}.weight`),
            ...(firstWave === undefined ? {} : { firstWave: positiveInteger(firstWave, `${entryName}.firstWave`) }) }
    })
}

/**
 * Board::PickGraveRisingZombieType for a level that names none of its own: its time's `graveZombies` that its waves or
 * pool bring (mZombieAllowed), all of them on a level that names no zombies (the sandboxes).
 */
function timeGraveZombies(time: BoardTime, waves: LevelDefinition['waves'],
    zombiePool: Array<{ id: string }> | undefined): LevelDefinition['graveZombies'] {
    const named = new Set([...zombiePool?.map(entry => entry.id) ?? [], ...waves?.flatMap(wave => wave.zombies) ?? []])
    const picks = named.size ? time.graveZombies?.filter(entry => named.has(entry.id)) : time.graveZombies
    return picks?.length ? picks : undefined
}

/** A board time's or a level's `graveZombies`: each a zombie ID taking its wave weight, or {id, weight}; never none. */
function graveZombieList(value: unknown, name: string,
    zombies: Record<string, ZombieDefinition>): NonNullable<LevelDefinition['graveZombies']> {
    const list = array(value, name).map((value, index) => {
        const entryName = `${name}[${index}]`
        const entry = typeof value === 'string' ? { id: value } as Record<string, unknown> : exact(value, ['id'], entryName, ['weight'])
        const id = qualifiedId(entry.id, `${entryName}.id`)
        const { wave } = reference(id, zombies, `${entryName}.id`)
        return { id, weight: positiveInteger(entry.weight ?? wave.weight, `${entryName}.weight`) }
    })
    if (!list.length) throw new Error(`${name} must not be empty`)
    return list
}

/** LevelDefinition.tutorialAdvice: each step's strings key, the hints' style and whether they show in the intro. */
function parseTutorialAdvice(value: unknown, name: string): NonNullable<LevelDefinition['tutorialAdvice']> {
    const source = exact(value, ['steps'], name, ['style', 'duringIntro'])
    const steps = Object.fromEntries(Object.entries(record(source.steps, `${name}.steps`)).map(([step, key]) => {
        if (typeof key !== 'string') throw new TypeError(`${name}.steps.${step} must be a string`)
        return [step, key]
    }))
    return {
        steps,
        ...(source.style === undefined ? {} : { style: oneOf(source.style, ['hint-stay', 'tutorial-level1-stay'] as const, `${name}.style`) }),
        ...(source.duringIntro === undefined ? {} : { duringIntro: trueFlag(source.duringIntro, `${name}.duringIntro`) }),
    }
}

function parseLevel(value: unknown, name: string, definitions: GameplayDefinitions): LevelDefinition {
    const source = exact(value, [
        'board', 'time', 'lawnMower', 'activeRows', 'startingSun', 'award',
    ], name, ['adventureIndex', 'tutorial', 'tutorialAdvice', 'waves', 'rules', 'nextLevel', 'seedPackets', 'firstWaveTicks', 'previewCapacity', 'waveCapacity', 'zombiePool', 'conveyor', 'initialPlants', 'persistent',
        'achievements', 'plantingLine', 'skySun', 'graves', 'graveZombies', 'poolZombies', 'openingRecharge', 'tools', 'itemClickPadding'])
    if (source.persistent !== undefined && typeof source.persistent !== 'boolean') throw new Error(`${name}.persistent must be a boolean`)
    if (source.achievements !== undefined && typeof source.achievements !== 'boolean') throw new Error(`${name}.achievements must be a boolean`)
    const boardId = qualifiedId(source.board, `${name}.board`)
    const board = reference(boardId, definitions.boards, `${name}.board`)
    if (typeof source.time !== 'string' || !Object.hasOwn(board.times, source.time)) throw new Error(`${name}.time must be one of its board's times`)
    const timeId = source.time
    const activeRows = boardRows(source.activeRows, `${name}.activeRows`, board.rows)
    if (activeRows.length === 0) throw new Error(`${name}.activeRows must not be empty`)
    let plantingLine: LevelDefinition['plantingLine']
    if (source.plantingLine !== undefined) {
        const line = exact(source.plantingLine, ['column'], `${name}.plantingLine`)
        plantingLine = { column: nonNegativeInteger(line.column, `${name}.plantingLine.column`) }
        if (plantingLine.column >= board.columns) throw new Error(`${name}.plantingLine.column is outside the board`)
    }

    // `null`: an empty slot.
    const seedPackets = source.seedPackets === undefined ? undefined : array(source.seedPackets, `${name}.seedPackets`).map((value, index) => {
        if (value === null) return null
        const id = qualifiedId(value, `${name}.seedPackets[${index}]`)
        reference(id, definitions.seeds, `${name}.seedPackets[${index}]`)
        return id
    })
    if (seedPackets && seedPackets.length > definitions.seedBank.maxSlots) throw new Error(`${name}.seedPackets exceeds the bank`)
    let conveyor: LevelDefinition['conveyor']
    if (source.conveyor !== undefined) {
        const data = exact(source.conveyor, ['seeds', 'capacity', 'spacing', 'entryX', 'moveTicks', 'spawnDelay', 'insertionGap', 'removalGap'], `${name}.conveyor`, ['initialSeed', 'initialDelayTicks'])
        conveyor = {
            ...(data.initialSeed === undefined ? {} : { initialSeed: qualifiedId(data.initialSeed, `${name}.conveyor.initialSeed`) }),
            ...(data.initialDelayTicks === undefined ? {} : { initialDelayTicks: positiveInteger(data.initialDelayTicks, `${name}.conveyor.initialDelayTicks`) }),
            capacity: positiveInteger(data.capacity, `${name}.conveyor.capacity`),
            spacing: positiveFinite(data.spacing, `${name}.conveyor.spacing`),
            entryX: nonNegativeInteger(data.entryX, `${name}.conveyor.entryX`),
            moveTicks: positiveInteger(data.moveTicks, `${name}.conveyor.moveTicks`),
            insertionGap: positiveFinite(data.insertionGap, `${name}.conveyor.insertionGap`),
            removalGap: positiveFinite(data.removalGap, `${name}.conveyor.removalGap`),
            spawnDelay: array(data.spawnDelay, `${name}.conveyor.spawnDelay`).map(value => {
                const entry = exact(value, ['minPackets', 'ticks'], `${name}.conveyor.spawnDelay`)
                return { minPackets: nonNegativeInteger(entry.minPackets, `${name}.conveyor.minPackets`), ticks: positiveInteger(entry.ticks, `${name}.conveyor.ticks`) }
            }),
            seeds: array(data.seeds, `${name}.conveyor.seeds`).map((value, index) => {
                const entry = exact(value, ['id', 'weight'], `${name}.conveyor.seeds[${index}]`)
                const id = qualifiedId(entry.id, `${name}.conveyor.seeds.id`)
                reference(id, definitions.seeds, `${name}.conveyor.seeds.id`)
                return { id, weight: positiveInteger(entry.weight, `${name}.conveyor.seeds.weight`) }
            }),
        }
        if (!conveyor.seeds.length || conveyor.spawnDelay[0]?.minPackets !== 0 ||
            conveyor.spawnDelay.some((entry, index, entries) => index > 0 && entry.minPackets <= entries[index - 1].minPackets)) throw new Error(`${name}.conveyor has invalid supply rules`)
        if (conveyor.initialSeed && !conveyor.seeds.some(seed => seed.id === conveyor!.initialSeed)) throw new Error(`${name}.conveyor.initialSeed is not in the supply`)
    }
    const plantPositions = (value: unknown, field: string) => array(value, field).map((item, index) => {
        const entryName = `${field}[${index}]`
        const entry = exact(item, ['seedId', 'row', 'column'], entryName, ['team'])
        const seedId = qualifiedId(entry.seedId, `${entryName}.seedId`)
        reference(seedId, definitions.seeds, `${entryName}.seedId`)
        const row = nonNegativeInteger(entry.row, `${entryName}.row`)
        const column = nonNegativeInteger(entry.column, `${entryName}.column`)
        if (!activeRows.includes(row) || column >= board.columns) throw new Error(`${entryName} is outside the lawn`)
        if (entry.team !== undefined && entry.team !== 'plants' && entry.team !== 'zombies') throw new Error(`${entryName}.team must be plants or zombies`)
        return { seedId, row, column, ...(entry.team === 'zombies' ? { team: 'zombies' as const } : {}) }
    })
    const initialPlants = source.initialPlants === undefined ? undefined : plantPositions(source.initialPlants, `${name}.initialPlants`)
    if (seedPackets && conveyor) throw new Error(`${name} cannot combine a conveyor and fixed seed packets`)
    // Neither: a level without waves (LevelDefinition.waves).
    if (source.waves !== undefined && source.rules !== undefined) throw new Error(`${name} cannot combine waves and rules`)
    const waves = source.waves === undefined ? undefined : parseLevelWaves(array(source.waves, `${name}.waves`), name, definitions)
    const rules = source.rules === undefined ? undefined : parseLevelRule(source.rules, `${name}.rules`)
    const zombiePool = source.zombiePool === undefined ? undefined : parseZombiePool(source.zombiePool, name, definitions)
    if (zombiePool && new Set(zombiePool.map(entry => entry.id)).size !== zombiePool.length) throw new Error(`${name}.zombiePool contains duplicate IDs`)
    const fills = rules !== undefined || !!waves?.some(wave => wave.points !== undefined)
    if (fills && !zombiePool?.some(entry => entry.weight > 0 && entry.points === 1 && (entry.firstWave ?? 1) === 1)) {
        throw new Error(`${name}.zombiePool must include a weighted one-point zombie`)
    }
    for (const wave of waves ?? []) if (wave.points !== undefined) {
        let spent = 0
        for (const id of wave.zombies) {
            const entry = zombiePool!.find(entry => entry.id === id)
            if (!entry) throw new Error(`${name}.zombiePool is missing ${id}`)
            spent += entry.points
        }
        if (spent > wave.points) throw new Error(`${name}.waves spends more than its points`)
    }
    if (source.openingRecharge !== undefined && source.openingRecharge !== false) throw new Error(`${name}.openingRecharge can only be false`)
    const tools = source.tools === undefined ? undefined : qualifiedIdArray(source.tools, `${name}.tools`)
    tools?.forEach((id, index) => reference(id, definitions.tools, `${name}.tools[${index}]`))
    const lawnMower = qualifiedId(source.lawnMower, `${name}.lawnMower`)
    // Of a kind that mows (ProjectileRegistry.validate).
    reference(lawnMower, definitions.projectiles, `${name}.lawnMower`)
    // Left out, the time's; null, none.
    const skySun = source.skySun === undefined ? undefined : source.skySun === null ? null : qualifiedId(source.skySun, `${name}.skySun`)
    if (skySun) reference(skySun, definitions.items, `${name}.skySun`)
    const graves = source.graves === undefined ? undefined : array(source.graves, `${name}.graves`).map((value, index) => {
        const entry = exact(value, ['column', 'count'], `${name}.graves[${index}]`)
        const column = nonNegativeInteger(entry.column, `${name}.graves[${index}].column`)
        const count = positiveInteger(entry.count, `${name}.graves[${index}].count`)
        if (column >= board.columns || count > activeRows.length) throw new Error(`${name}.graves[${index}] does not fit the lawn`)
        return { column, count }
    })
    if (graves && new Set(graves.map(grave => grave.column)).size !== graves.length) throw new Error(`${name}.graves must contain unique columns`)
    const graveZombies = source.graveZombies === undefined ? timeGraveZombies(board.times[timeId], waves, zombiePool)
        : graveZombieList(source.graveZombies, `${name}.graveZombies`, definitions.zombies)
    if (graves?.length && !graveZombies) throw new Error(`${name}.graves need graveZombies, its own or its time's`)
    const award = record(source.award, `${name}.award`)
    let parsedAward: LevelDefinition['award']
    if (award.kind === 'seed') {
        exact(award, ['kind', 'id'], `${name}.award`)
        parsedAward = { kind: 'seed', id: qualifiedId(award.id, `${name}.award.id`) }
    } else if (award.kind === 'tool' || award.kind === 'unlock') {
        exact(award, ['kind', 'id', 'titleKey', 'nameKey', 'descriptionKey', 'width', 'height'], `${name}.award`,
            award.kind === 'unlock' ? ['opens', 'unlocks'] : [])
        const fields = { id: qualifiedId(award.id, `${name}.award.id`),
            titleKey: nonEmptyString(award.titleKey, `${name}.award.titleKey`), nameKey: nonEmptyString(award.nameKey, `${name}.award.nameKey`),
            descriptionKey: nonEmptyString(award.descriptionKey, `${name}.award.descriptionKey`),
            width: positiveInteger(award.width, `${name}.award.width`), height: positiveInteger(award.height, `${name}.award.height`) }
        if (award.kind === 'tool') {
            reference(fields.id, definitions.tools, `${name}.award.id`)
            parsedAward = { kind: 'tool', ...fields }
        }
        else {
            let opens: AwardOpens | undefined
            if (award.opens !== undefined) {
                const source = exact(award.opens, ['page', 'buttonKey'], `${name}.award.opens`, ['dialog'])
                if (source.page !== 'almanac' && source.page !== 'store') throw new Error(`${name}.award.opens.page must be almanac or store`)
                if (source.dialog !== undefined && source.page !== 'store') throw new Error(`${name}.award.opens.dialog needs the store`)
                opens = { page: source.page, buttonKey: nonEmptyString(source.buttonKey, `${name}.award.opens.buttonKey`),
                    ...(source.dialog === undefined ? {} : { dialog: positiveInteger(source.dialog, `${name}.award.opens.dialog`) }) }
            }
            if (award.unlocks !== undefined && !UNLOCKED_ENTRIES.includes(award.unlocks as string)) {
                throw new Error(`${name}.award.unlocks must be almanac, store or garden`)
            }
            parsedAward = { kind: 'unlock', ...fields, ...opens && { opens },
                ...award.unlocks !== undefined && { unlocks: award.unlocks as UnlockedEntry } }
        }
    } else if (award.kind === 'note') {
        exact(award, ['kind', 'id', 'titleKey', 'width', 'height'], `${name}.award`)
        parsedAward = { kind: 'note', id: qualifiedId(award.id, `${name}.award.id`), titleKey: nonEmptyString(award.titleKey, `${name}.award.titleKey`),
            width: positiveInteger(award.width, `${name}.award.width`), height: positiveInteger(award.height, `${name}.award.height`) }
    } else throw new Error(`${name}.award.kind must be seed, tool, unlock or note`)

    return {
        ...(source.adventureIndex === undefined ? {} : { adventureIndex: positiveInteger(source.adventureIndex, `${name}.adventureIndex`) }),
        ...(source.persistent === undefined ? {} : { persistent: source.persistent as boolean }),
        ...(source.itemClickPadding === undefined ? {} : { itemClickPadding: (() => {
            const padding = exact(source.itemClickPadding, ['size', 'height'], `${name}.itemClickPadding`)
            return { size: nonNegativeFinite(padding.size, `${name}.itemClickPadding.size`), height: nonNegativeFinite(padding.height, `${name}.itemClickPadding.height`) }
        })() }),
        ...(source.achievements === undefined ? {} : { achievements: source.achievements as boolean }),
        ...(source.nextLevel === undefined ? {} : { nextLevel: qualifiedId(source.nextLevel, `${name}.nextLevel`) }),
        board: boardId,
        time: timeId,
        activeRows,
        startingSun: nonNegativeInteger(source.startingSun, `${name}.startingSun`),
        ...(seedPackets === undefined ? {} : { seedPackets }),
        ...(initialPlants === undefined ? {} : { initialPlants }),
        ...(plantingLine === undefined ? {} : { plantingLine }),
        ...(conveyor === undefined ? {} : { conveyor }),
        ...(source.openingRecharge === false ? { openingRecharge: false as const } : {}),
        ...(tools === undefined ? {} : { tools }),
        lawnMower,
        ...(skySun === undefined ? {} : { skySun }),
        ...(graves === undefined ? {} : { graves }),
        ...(graveZombies === undefined ? {} : { graveZombies }),
        ...(source.poolZombies === undefined ? {} : { poolZombies: nonNegativeInteger(source.poolZombies, `${name}.poolZombies`) }),
        ...(waves === undefined ? {} : { waves }),
        ...(rules === undefined ? {} : { rules }),
        ...(zombiePool === undefined ? {} : { zombiePool }),
        ...(source.firstWaveTicks === undefined ? {} : { firstWaveTicks: positiveInteger(source.firstWaveTicks, `${name}.firstWaveTicks`) }),
        ...(source.previewCapacity === undefined ? {} : { previewCapacity: positiveInteger(source.previewCapacity, `${name}.previewCapacity`) }),
        ...(source.waveCapacity === undefined ? {} : { waveCapacity: positiveInteger(source.waveCapacity, `${name}.waveCapacity`) }),
        // The tutorial is a server script: GameplayRegistry checks it is installed (TutorialRegistry.validate).
        ...(source.tutorial === undefined ? {} : { tutorial: registeredName(source.tutorial, `${name}.tutorial`) }),
        ...(source.tutorialAdvice === undefined ? {} : { tutorialAdvice: parseTutorialAdvice(source.tutorialAdvice, `${name}.tutorialAdvice`) }),
        award: parsedAward,
    }
}

function mapped<T>(
    value: unknown,
    name: string,
    parse: (entry: unknown, entryName: string, id: string) => T,
): Record<string, T> {
    const source = record(value, name)
    const result: Record<string, T> = {}
    for (const [id, entry] of Object.entries(source)) {
        qualifiedId(id, `${name} key`)
        result[id] = parse(entry, `${name}.${id}`, id)
    }
    return result
}

function qualifiedIdArray(value: unknown, name: string): string[] {
    return array(value, name).map((entry, index) => qualifiedId(entry, `${name}[${index}]`))
}

function rect(value: unknown, name: string): Rect {
    const source = exact(value, ['x', 'y', 'width', 'height'], name)
    return {
        x: finite(source.x, `${name}.x`),
        y: finite(source.y, `${name}.y`),
        width: positiveFinite(source.width, `${name}.width`),
        height: positiveFinite(source.height, `${name}.height`),
    }
}

function reference<T>(id: string, entries: Record<string, T>, name: string): T {
    const entry = entries[id]
    if (entry === undefined) throw new Error(`${name} references unknown ID ${id}`)
    return entry
}

function qualifiedId(value: unknown, name: string): string {
    if (!isQualifiedId(value)) throw new Error(`${name} must be a qualified ID`)
    return value
}

function registeredName(value: unknown, name: string): string {
    if (!isRegisteredName(value)) throw new Error(`${name} must be a name: the base's without a namespace, a Mod's with its own`)
    return value
}
