import type { World } from '@/server/state/World'
import type { GameplayDefinitions } from '@/shared/content/gameplay'
import type { SeedAvailability, Team } from '@/shared/protocol'
import { plantTeam, seedTeam } from '@/shared/content/teams'
import { plantsInPlay } from '../level/lawn'
import { LevelStateResource, SeedBankResource, type SeedBankState, type SeedCard, type SeedPacketState } from '../state/resources'
import { getDebugRules } from '../debug/debugRules'
import { getAvailableSun } from '../items/items'

export function selectedSeedId(bank: SeedBankState): string | undefined {
    return selectedPacket(bank)?.seedId
}

/** The side the held packet puts down on when it is not its seed's own (`/seed {slot} {seed} {team}`). */
export function selectedTeam(bank: SeedBankState): Team | undefined {
    return selectedPacket(bank)?.team
}

/** The held packet's card, from a bank slot or the belt. */
function selectedPacket(bank: SeedBankState): SeedCard | null | undefined {
    const selected = bank.selection
    return selected.mode === 'seed' ? bank.packets[selected.slot] : selected.mode === 'conveyor'
        ? bank.conveyor?.packets.find(packet => packet.id === selected.packetId)?.card : undefined
}

/** The bank has no packet of `seedId`; while it is chosen (the chooser, `/repick`) its choice is not made yet. */
export function bankLacks(world: World, seedId: string): boolean {
    const bank = world.resources.get(SeedBankResource)
    return bank.choosing !== true && !bank.repick && !bank.packets.some(packet => packet?.seedId === seedId)
}

/** What a seed costs to plant: its sun, or nothing under `/suncost false`. */
export function seedSunCost(world: World, definitions: GameplayDefinitions, seedId: string): number {
    return getDebugRules(world).sunCost ? definitions.seeds[seedId].sunCost : 0
}

/** The seed's cost is covered by the sun there is and the sun on its way to the counter. */
export function seedAffordable(world: World, definitions: GameplayDefinitions, seedId: string): boolean {
    return getAvailableSun(world, definitions) >= seedSunCost(world, definitions, seedId)
}

/**
 * SeedPacket::CanPickUp: a bank packet can be taken up once it has recharged (always under `/cooldown false`), its seed
 * is affordable with the sun there is and is on its way to the counter, and, an upgrade's, a plant it upgrades stands on
 * the lawn (Board::PlantingRequirementsMet's CountPlantByType). Not in the original, whose plants are of one side: a
 * plant of the packet's side; and under `/plantanywhere`, as under the original's mEasyPlantingCheat, it need not.
 */
export function packetAvailability(world: World, definitions: GameplayDefinitions, packet: SeedPacketState, tick: number): SeedAvailability {
    if (getDebugRules(world).cooldown && packet.readyAtTick > tick) return { reason: 'seed-not-ready', warningKey: 'WAITING_FOR_SEED' }
    if (!seedAffordable(world, definitions, packet.seedId)) return { reason: 'not-enough-sun', warningKey: 'NOT_ENOUGH_SUN' }
    const seed = definitions.seeds[packet.seedId], upgrade = seed.kind === 'plant' ? seed.upgrade : undefined
    if (upgrade && !getDebugRules(world).plantAnywhere) {
        const team = packet.team ?? seedTeam(seed)
        if (![...plantsInPlay(world)].some(plant => plant.typeId === upgrade.of && plantTeam(plant) === team)) {
            return { reason: 'needs-upgrade', warningKey: upgrade.packetWarning }
        }
    }
    return {}
}

/**
 * SeedPacket::SetPacketType: the recharge a packet starts with as it goes into the bank, none on a level without it
 * (`openingRecharge: false`) or under `/cooldown false`.
 */
export function openingCooldown(world: World, definitions: GameplayDefinitions, seedId: string): number {
    if (world.resources.get(LevelStateResource).definition.openingRecharge === false || !getDebugRules(world).cooldown) return 0
    return definitions.seeds[seedId].initialCooldownTicks ?? 0
}
