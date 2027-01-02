import type { GameSystem, World } from '@/server/state/World'
import type { GameplayDefinitions } from '@/shared/content/gameplay'
import { graves } from '../gridItems/graves'
import { plantsInPlay } from './lawn'
import { pickWeighted } from '@/shared/random'
import { animateCurve } from '@/shared/content/animation'
import { LevelStateResource, RandomResource, SeedBankResource, WaveResource } from '../state/resources'
import { levelAwardDropped } from './levelAward'

export function startConveyor(world: World): void {
    const level = world.resources.get(LevelStateResource)
    const rules = level.definition.conveyor
    if (!rules) return
    const conveyor = world.resources.get(SeedBankResource).conveyor!
    if (rules.initialSeed) conveyor.packets.push({ id: conveyor.nextId++, x: rules.entryX, card: { seedId: rules.initialSeed } })
    conveyor.spawnAtTick = rules.initialDelayTicks ?? rules.spawnDelay[0].ticks
    world.resources.get(WaveResource).nextWaveAtTick = level.definition.firstWaveTicks
}

/** SeedBank::UpdateConveyorBelt and Challenge's weighted packet supply. */
export function createConveyorSystem(definitions: GameplayDefinitions): GameSystem {
    const isGraveBuster = (seedId: string) => {
        const seed = definitions.seeds[seedId]
        return seed.kind === 'plant' && !!definitions.plants[seed.id].graveBuster
    }
    return { id: 'pvz:conveyor', run({ world, tick }) {
        const level = world.resources.get(LevelStateResource)
        const rules = level.definition.conveyor
        if (!rules || level.paused || level.result !== 'playing') return
        if (levelAwardDropped(world)) return
        const conveyor = world.resources.get(SeedBankResource).conveyor!
        if (++conveyor.moveTicks % rules.moveTicks === 0) {
            conveyor.packets.forEach((packet, index) => { packet.x = Math.max(index * rules.spacing, packet.x - 1) })
        }
        if (tick < conveyor.spawnAtTick) return
        const count = conveyor.packets.length
        conveyor.spawnAtTick = tick + rules.spawnDelay.filter(entry => count >= entry.minPackets).at(-1)!.ticks
        if (count >= rules.capacity) return
        let supply = rules.seeds
        if (supply.some(seed => isGraveBuster(seed.id))) {
            const planted = [...plantsInPlay(world)].filter(plant => definitions.plants[plant.typeId].graveBuster).length
            const waiting = conveyor.packets.filter(packet => isGraveBuster(packet.card.seedId)).length
            if (planted + waiting >= graves(world).length) supply = supply.filter(seed => !isGraveBuster(seed.id))
        }
        // Challenge::UpdateConveyorBelt applies duplicate weights after the grave limit and a seed's taper.
        const choices = supply.map(seed => {
            const count = conveyor.packets.filter(packet => packet.card.seedId === seed.id).length
            const tapered = taperedWeight(world, definitions, seed.id, seed.weight, count)
            const weight = rules.seeds.length <= 2 ? tapered : count >= 4 ? 1 : count >= 3 ? 5
                : seed.id === conveyor.lastSeedId ? Math.trunc(tapered / 2) : tapered
            return { ...seed, weight }
        })
        if (!choices.some(seed => seed.weight > 0)) return
        const seed = pickWeighted(choices, world.resources.get(RandomResource))
        const previousOffset = count ? conveyor.packets[count - 1].x - (count - 1) * rules.spacing : 0
        let offset = rules.entryX - (rules.spacing + rules.removalGap) * count
        if (count && offset < previousOffset) offset = previousOffset + rules.insertionGap
        conveyor.packets.push({ id: conveyor.nextId++, x: count * rules.spacing + offset, card: { seedId: seed.id } })
        conveyor.lastSeedId = seed.id
    } }
}

/**
 * Challenge::UpdateConveyorBelt: a seed with a `conveyorTaper` (the Lily Pad's 18) weighs less the more of its plant are
 * on the lawn (Board::CountPlantByType) and of it on the belt, from its weight down to 1 at the taper (TodAnimateCurve,
 * linear).
 */
export function taperedWeight(world: World, definitions: GameplayDefinitions, seedId: string, weight: number, onBelt: number): number {
    const seed = definitions.seeds[seedId]
    if (seed.kind !== 'plant' || seed.conveyorTaper === undefined) return weight
    const onLawn = [...plantsInPlay(world)].filter(plant => plant.typeId === seed.id).length
    return animateCurve(0, seed.conveyorTaper, onLawn + onBelt, weight, 1)
}
