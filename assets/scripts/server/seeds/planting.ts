import type { SeedAvailability } from '@/shared/protocol/index'
import { seedTeam, type Team } from '@/shared/content/teams'
import { cellPosition, isWaterCell, type SeedDefinition, zombieOverWater, zombieRowY } from '@/shared/content/gameplay'
import { spawnZombie } from '../zombies/spawn'
import { putInWater } from '../zombies/swim'
import { EconomyStateResource, LevelStateResource, RandomResource, SeedBankResource, type SeedBankState } from '../state/resources'
import { getDebugRules } from '../debug/debugRules'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { adviceShown, displayAdviceOnce } from '../tutorials/advice'
import { PlantFactoryResource } from '../plants/Plant'
import { startPlantAnimations } from '../plants/animation'
import { packetAvailability, seedSunCost, selectedSeedId, selectedTeam } from './seedBank'
import type { CommandRejectionCode, Session } from '../session/session'
import { getActiveTutorial } from '../tutorials'
import { levelRule } from '../rules/registry'
import { clearCursor } from './cursor'
import { placeGrave } from '../gridItems/graves'
import { graveAt } from '@/shared/content/graves'
import { cellPlant, type PlantingLawn, type PlantingRefusal, plantingRefusal, type PlantLayer } from '@/shared/content/planting'
import { lawnPlants, plantInPlay } from '../level/lawn'
import { gridItems } from '../gridItems/gridItems'
import { placeCrater } from '../gridItems/craters'
import { craterAt } from '@/shared/content/craters'

const CANT_AFFORD_ADVICE = 'ADVICE_CANT_AFFORD_PLANT'

/** Board::MouseDownWithPlant: what a placement refused by Board::CanPlantAt answers. */
const REJECTIONS: Record<PlantingRefusal, CommandRejectionCode> = {
    'row-not-active': 'row-not-active', 'column-out-of-range': 'column-out-of-range', 'rule-closed': 'column-out-of-range',
    'past-line': 'column-out-of-range', 'cell-occupied': 'cell-occupied', 'cell-has-grave': 'cell-has-grave',
    'not-on-grave': 'cell-has-grave', 'cell-needs-grave': 'cell-needs-grave', 'cell-has-own-grave': 'cell-has-own-grave',
    'cell-has-crater': 'cell-has-crater', 'not-on-crater': 'cell-has-crater',
    'cell-needs-water': 'cell-needs-water', 'cell-needs-lily-pad': 'cell-needs-lily-pad', 'cell-needs-soil': 'cell-needs-soil',
    'cell-has-ice': 'cell-has-ice', 'cell-needs-ice': 'cell-needs-ice',
}

/** Board::MouseDownWithPlant: advice for terrain that refuses the held seed. */
const PLANTING_ADVICE: Partial<Record<PlantingRefusal, string>> = {
    'not-on-grave': 'ADVICE_PLANT_NOT_ON_GRAVE', 'cell-needs-grave': 'ADVICE_GRAVEBUSTERS_ON_GRAVES',
    'not-on-crater': 'ADVICE_PLANT_NOT_ON_CRATER',
    'cell-needs-lily-pad': 'ADVICE_PLANT_NOT_ON_WATER',
}

/**
 * Board::MouseDownWithPlant's advice for a refused plant seed: an aquatic seed's own only for a cell that is not water (its
 * branch says nothing of any other), a crater's on water ADVICE_CANT_PLANT_THERE, and off the soil its seed's own.
 */
function plantingAdvice(seed: SeedDefinition, refusal: PlantingRefusal, water: boolean): string | undefined {
    if (seed.kind === 'plant' && seed.placement === 'water') return refusal === 'cell-needs-water' ? seed.needsWater : undefined
    if (seed.kind === 'plant' && refusal === 'cell-needs-soil') return seed.needsSoil
    return refusal === 'not-on-crater' && water ? 'ADVICE_CANT_PLANT_THERE' : PLANTING_ADVICE[refusal]
}

/**
 * Seed selection and planting. Mods wrap these through `host.around(planting, name, ...)`; the functions call each
 * other through this object so a wrapper also applies inside the host's own rules.
 */
export const planting = {
    /** `slot` picks one bank packet; without it, the first packet holding `seedId` answers. */
    seedAvailability(session: Session, seedId: string, packetId?: number, slot?: number): SeedAvailability {
        const { world, definitions } = session
        const seedBank = world.resources.get(SeedBankResource)
        if (packetId !== undefined) return seedBank.conveyor?.packets.some(packet => packet.id === packetId && packet.card.seedId === seedId)
            ? {} : { reason: 'seed-not-available' }
        const packet = slot === undefined ? seedBank.packets.find(packet => packet?.seedId === seedId) : seedBank.packets[slot]
        if (packet?.seedId !== seedId) return { reason: 'seed-not-available' }
        return packetAvailability(world, definitions, packet, session.gameplayTick)
    },

    /** Feedback for a refused selection; returns the rejection. */
    rejectSeed(session: Session, _seedId: string, availability: SeedAvailability): CommandRejectionCode | undefined {
        if (availability.reason === 'seed-not-ready') getActiveTutorial(session.world)?.seedRejected?.(session.world, availability.reason)
        else if (availability.reason === 'not-enough-sun') notEnoughSun(session)
        return availability.reason
    },

    selectSeed(session: Session, seedId: string, requestedSlot?: number): CommandRejectionCode | undefined {
        const { world } = session
        const seedBank = world.resources.get(SeedBankResource)
        // Without a slot, prefer a ready copy of the seed so a recharging duplicate does not hide it.
        const slots = seedBank.packets.flatMap((packet, slot) => packet?.seedId === seedId ? [slot] : [])
        const slot = requestedSlot ?? slots.find(slot => !planting.seedAvailability(session, seedId, undefined, slot).reason) ?? slots[0]
        const availability = planting.seedAvailability(session, seedId, undefined, slot)
        if (availability.reason) return planting.rejectSeed(session, seedId, availability)
        if (adviceShown(world, CANT_AFFORD_ADVICE)) {
            emitServerEvent(world.resources.get(EventQueueResource), 'adviceCleared', { key: CANT_AFFORD_ADVICE })
        }
        seedBank.selection = { mode: 'seed', slot: slot! }
        getActiveTutorial(world)?.seedSelected?.(world, seedId)
    },

    selectConveyorPacket(session: Session, packetId: number): CommandRejectionCode | undefined {
        const bank = session.world.resources.get(SeedBankResource)
        const packet = bank.conveyor?.packets.find(packet => packet.id === packetId)
        if (!packet) return 'seed-not-available'
        const availability = planting.seedAvailability(session, packet.card.seedId, packet.id)
        if (availability.reason) return planting.rejectSeed(session, packet.card.seedId, availability)
        bank.selection = { mode: 'conveyor', packetId: packet.id }
    },

    /** Plants the selected seed, spending its sun and starting its recharge. */
    placePlant(session: Session, row: number, column: number): CommandRejectionCode | undefined {
        const { world, gameplayTick, definitions } = session
        const seedBank = world.resources.get(SeedBankResource)
        const seedId = selectedSeedId(seedBank)
        if (!seedId) return 'no-seed-selected'

        const packet = seedBank.selection.mode === 'seed' ? seedBank.packets[seedBank.selection.slot] : undefined
        const seed = definitions.seeds[seedId]
        // A bank packet still has to be usable as it goes down (SeedPacket::CanPickUp); a conveyor's seeds cost nothing.
        const sunCost = packet ? seedSunCost(world, definitions, seedId) : 0
        const availability = packet ? packetAvailability(world, definitions, packet, gameplayTick) : {}
        if (availability.reason === 'seed-not-ready') return 'seed-not-ready'
        if (availability.reason === 'not-enough-sun') {
            notEnoughSun(session)
            return 'not-enough-sun'
        }
        // Board::MouseDownWithPlant: where the rules say so (Whack-a-Zombie), a seed refused by Board::CanPlantAt is
        // dropped (RefreshSeedPacketFromCursor with FOLEY_DROP) instead of staying in hand.
        const refuseCell = (code: CommandRejectionCode): CommandRejectionCode => {
            if (levelRule(world)?.dropsRefusedSeeds) {
                clearCursor(world)
                getActiveTutorial(world)?.seedCanceled?.(world, definitions, gameplayTick)
                emitServerEvent(world.resources.get(EventQueueResource), 'seedDropped', {})
            }
            return code
        }
        const team = selectedTeam(seedBank) ?? seedTeam(seed)
        const placed = () => getActiveTutorial(world)?.seedPlaced?.(world, definitions, gameplayTick, seedId)
        const refusal = plantingRefusal(sessionLawn(session), seed, team, row, column)
        if (refusal) {
            // Board::MouseDownWithPlant: the line's advice once a game; Board::DisplayAdvice remembers a grave's help
            // index for the rest of this game, and the next planting clears it.
            if (refusal === 'past-line') displayAdviceOnce(world, 'ADVICE_NOT_PASSED_LINE', 'hint')
            const advice = plantingAdvice(seed, refusal, isWaterCell(world.resources.get(LevelStateResource).terrain, row, column))
            if (advice && displayAdviceOnce(world, advice, 'hint')) session.plantingAdvice = advice
            return refuseCell(REJECTIONS[refusal])
        }
        if (seed.kind === 'zombie') {
            const entity = planting.placeZombie(session, seed.id, row, column, team)
            spendSeed(session, seed, packet, sunCost)
            emitServerEvent(world.resources.get(EventQueueResource), 'zombiePlaced', { entityId: entity, typeId: seed.id, row, column })
            placed()
            return
        }
        if (seed.kind === 'grave') {
            // On the plants' side when its packet is, so its zombies rise there too.
            placeGrave(world, definitions, row, column, gameplayTick, team === 'plants' ? 'plants' : undefined)
            spendSeed(session, seed, packet, sunCost)
            emitServerEvent(world.resources.get(EventQueueResource), 'gravePlaced', { seedId, row, column })
            placed()
            return
        }
        if (seed.kind === 'crater') {
            placeCrater(world, definitions, row, column, seed.craterTicks, team)
            spendSeed(session, seed, packet, sunCost)
            emitServerEvent(world.resources.get(EventQueueResource), 'craterPlaced', { seedId, row, column })
            placed()
            return
        }
        if (session.plantingAdvice) {
            emitServerEvent(world.resources.get(EventQueueResource), 'adviceCleared', { key: session.plantingAdvice })
            session.plantingAdvice = undefined
        }

        const entity = planting.createPlant(session, seedId, row, column, team)
        spendSeed(session, seed, packet, sunCost)
        getActiveTutorial(world)?.plantPlaced?.(world, definitions, gameplayTick, seed.id)
        placed()
        emitServerEvent(world.resources.get(EventQueueResource), 'plantPlaced', {
            entityId: entity,
            typeId: seed.id,
            row,
            column,
        })
    },

    /**
     * Challenge::IZombiePlaceZombie: the zombie stands in the row, 30 left of the cell, on `team`'s side, as its kind
     * stands put down (Zombie.putDown: a bobsled team on its sled); one on the plants' side `facingRightOffsetX` further;
     * over water as it would be on its ticks (zombieOverWater by its Zombie.poolProbe, checkForPool's) it goes straight
     * into it (putInWater) first, so that it is put down in it.
     */
    placeZombie(session: Session, typeId: string, row: number, column: number, team: Team = 'zombies'): number {
        const { world, definitions } = session
        const { board, terrain } = world.resources.get(LevelStateResource)
        const offsetX = team === 'plants' ? definitions.zombies[typeId].facingRightOffsetX ?? 0 : 0
        const x = cellPosition(board, row, column).x - 30 + offsetX
        const entity = spawnZombie(world, definitions, typeId, row, x, zombieRowY(board, row), { team }), zombie = world.zombies.get(entity)!
        const definition = definitions.zombies[typeId]
        if (zombieOverWater(board, terrain, { poolProbe: zombie.poolProbe() }, team, row, Math.trunc(x))) putInWater(world, zombie, definition, world.resources.get(RandomResource))
        zombie.putDown(world)
        return entity
    },

    /** Creates the plant of `seedId` in a cell without any planting checks, on the plants' side unless `team` says otherwise. */
    createPlant(session: Session, seedId: string, row: number, column: number, team?: Team): number {
        const { world, gameplayTick, definitions } = session
        const level = world.resources.get(LevelStateResource)
        const plantedSeed = definitions.seeds[seedId]
        if (plantedSeed.kind !== 'plant') throw new Error(`${seedId} is a ${plantedSeed.kind} seed, not a plant seed`)
        const definition = definitions.plants[plantedSeed.id]
        const offset = definition.plantingOffset, random = world.resources.get(RandomResource)
        const entity = world.createEntity(), cell = cellPosition(level.board, row, column)
        const position = {
            x: cell.x + (offset ? random.integer(offset.min.x, offset.max.x) : 0),
            y: cell.y + (offset ? random.integer(offset.min.y, offset.max.y) : 0),
            row,
        }
        // Made as its kind (PlantFactoryResource), which starts it on what it does of its own (Plant.start).
        const plant = world.resources.get(PlantFactoryResource).create(plantedSeed.id)
        plant.id = entity
        plant.position = position
        plant.seedId = seedId
        plant.column = column
        if (team === 'zombies') plant.team = team
        world.insert(world.plants, plant)
        plant.start(random, gameplayTick)
        startPlantAnimations(plant, definition, plant.asleep(world), random)
        return entity
    },

    /** The plant holding a cell (holdsCell), if any: its top one (cellPlant), or with `layer` its plant of that layer. */
    findPlantAt(session: Session, row: number, column: number, layer?: PlantLayer): number | undefined {
        return cellPlant(session.definitions.plants, lawnPlants(session.world), row, column, layer)?.id
    },
}

/** The World as the shared planting decision reads it; its plants are planting.findPlantAt's, so a wrapper of it applies. */
function sessionLawn(session: Session): PlantingLawn {
    const { world } = session
    const { definition, board, terrain, iceTrails } = world.resources.get(LevelStateResource)
    return {
        level: definition, board, terrain, iceTrails, rule: levelRule(world), anywhere: getDebugRules(world).plantAnywhere,
        plantAt: (row, column, layer) => {
            const entity = planting.findPlantAt(session, row, column, layer)
            return entity === undefined ? undefined : plantInPlay(world, entity)
        },
        graveAt: (row, column) => graveAt(gridItems(world), row, column),
        craterAt: (row, column) => craterAt(gridItems(world), row, column),
    }
}

/** SeedPacket::WasPlanted: the seed's sun is spent, its packet (or conveyor packet) used and the cursor cleared. */
function spendSeed(session: Session, seed: SeedDefinition, packet: SeedBankState['packets'][number] | undefined, sunCost: number): void {
    const { world, gameplayTick } = session
    const seedBank = world.resources.get(SeedBankResource)
    if (seedBank.conveyor) {
        const conveyor = seedBank.conveyor
        const packetId = seedBank.selection.mode === 'conveyor' ? seedBank.selection.packetId : undefined
        // Positions are absolute; the remaining packets close the gap through normal belt movement.
        conveyor.packets = conveyor.packets.filter(packet => packet.id !== packetId)
        emitServerEvent(world.resources.get(EventQueueResource), 'adviceCleared', { key: 'ADVICE_NOT_PASSED_LINE' })
    }
    const economy = world.resources.get(EconomyStateResource)
    const bankSpend = Math.min(economy.sun, sunCost)
    economy.sun -= bankSpend
    economy.pendingSunSpend += sunCost - bankSpend
    if (packet) {
        packet.cooldownTotal = getDebugRules(world).cooldown ? seed.cooldownTicks : 0
        packet.readyAtTick = gameplayTick + packet.cooldownTotal
    }
    clearCursor(world)
}

function notEnoughSun(session: Session): void {
    emitServerEvent(session.world.resources.get(EventQueueResource), 'sunFlash', {})
    getActiveTutorial(session.world)?.seedRejected?.(session.world, 'not-enough-sun')
}
