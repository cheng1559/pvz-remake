import type { GameSystem, World } from '@/server/state/World'
import { cellPosition, type GameplayDefinitions, hasWater, isPoolRow, type ZombieDefinition, zombieOverWater, zombieRowY } from '@/shared/content/gameplay'
import { LevelStateResource, RandomResource, WaveResource, type WaveState } from '../state/resources'
import type { Zombie } from '../zombies/Zombie'
import { pickZombieSpawnX, spawnZombie } from '../zombies/spawn'
import { putInWater } from '../zombies/swim'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { clearAdvice, showAdvice } from '../tutorials/advice'
import { tryDropLevelAward } from './levelAward'
import { updateGraveSpawns } from '../gridItems/graves'
import { levelRule } from '../rules/registry'
import { isEnemyZombie, type Team } from '@/shared/content/teams'
import { iceReaches, iceTrail } from './iceTrails'
import { attractingRake } from '../gridItems/rakes'

const NEXT_WAVE_DELAY_TICKS = 2500
const NEXT_WAVE_DELAY_RANGE_TICKS = 600
const EARLY_WAVE_CHECK_TICKS = 400
const EARLY_WAVE_DELAY_TICKS = 200
const SHIELD_HEALTH_SHARE = Math.fround(0.2)

/**
 * Board::TotalZombiesHealthInWave: body and helm count in full, the shield at 0.2f. The int
 * total adds each zombie's float sum, truncated.
 */
function addWaveHealth(total: number, zombie: Zombie): number {
    const health = zombie.shieldHealth > 0
        ? Math.fround(zombie.health + zombie.helmHealth + Math.fround(zombie.shieldHealth * SHIELD_HEALTH_SHARE)) : zombie.health + zombie.helmHealth
    return Math.trunc(Math.fround(total + health))
}

/**
 * Board::TotalZombiesHealthInWave: of a wave's zombies, those walking, eating or in the air, but for mind-controlled ones
 * and those with a leader (mRelatedZombieID: a bobsled team's riders while it has its sled).
 */
function waveHealth(world: World, entities: readonly number[]): number {
    return entities.reduce((total, entity) => {
        const zombie = world.zombies.get(entity)
        return (zombie?.state === 'walking' || zombie?.state === 'eating' || zombie?.state === 'airborne') && isEnemyZombie(zombie) && zombie.leader === undefined
            ? addWaveHealth(total, zombie) : total
    }, 0)
}

/** How many of each zombie the level's waves bring, which the intro's street shows (streetZombies). */
export function waveZombieCounts(world: World): Record<string, number> {
    const counts: Record<string, number> = {}
    for (const wave of world.resources.get(WaveResource).plan) for (const id of wave.zombies) counts[id] = (counts[id] ?? 0) + 1
    return counts
}

/**
 * Board::NextWaveComing, once for each wave as it is about to come (`waves.index`): the final wave's banner before the
 * last one, and the awooga before the first or else the siren where `siren` says (a flag wave; on Whack-a-Zombie, the
 * last wave). A rule that counts its own waves calls it too.
 */
export function nextWaveComing(world: World, siren: boolean): void {
    const waves = world.resources.get(WaveResource)
    if (waves.announcedWave === waves.index) return
    waves.announcedWave = waves.index
    const events = world.resources.get(EventQueueResource)
    if (waves.index + 1 === waves.plan.length) emitServerEvent(events, 'finalWave', {})
    emitServerEvent(events, 'nextWaveComing', waves.index === 0 ? { first: true } : siren ? { siren: true } : {})
    // ClearAdvice(ADVICE_HUGE_WAVE) as its countdown ends, unless another message waits to take its place.
    clearAdvice(world, HUGE_WAVE_ADVICE)
}

/** Board::UpdateZombieSpawning: the huge wave's message, DisplayAdviceAgain as its countdown starts (`hugeWave`). */
export function announceHugeWave(world: World): void {
    emitServerEvent(world.resources.get(EventQueueResource), 'hugeWave', {})
    showAdvice(world, HUGE_WAVE_ADVICE, 'huge-wave')
}

const HUGE_WAVE_ADVICE = 'ADVICE_HUGE_WAVE'

export function createWaveSystem(definitions: GameplayDefinitions): GameSystem {
    return {
        id: 'pvz:waves',
        run({ world, tick, commands }) {
            const level = world.resources.get(LevelStateResource)
            // Challenge::UpdateZombieSpawning: some rules raise their own zombies.
            if (level.result !== 'playing' || level.paused || levelRule(world)?.spawnsZombies) return

            const waves = world.resources.get(WaveResource)
            updateGraveSpawns(world, definitions, tick)
            if (waves.index >= waves.plan.length) {
                tryDropLevelAward(world, commands)
                return
            }
            if (waves.nextWaveAtTick === undefined) return
            const nextIsFlag = waves.plan[waves.index].flagWave === true
            const health = waveHealth(world, waves.zombieIds)
            // Board::UpdateZombieSpawning returns during the huge wave countdown, so it cannot be shortened.
            if (!waves.hugeWaveAnnounced && waves.accelerateAtTick !== undefined && tick >= waves.accelerateAtTick &&
                (!nextIsFlag && health <= waves.healthToNextWave || health <= 0)) {
                waves.nextWaveAtTick = Math.min(waves.nextWaveAtTick, tick + EARLY_WAVE_DELAY_TICKS)
                waves.accelerateAtTick = undefined
            }
            if (nextIsFlag && !waves.hugeWaveAnnounced && tick >= waves.nextWaveAtTick - 5) {
                waves.hugeWaveAnnounced = true
                waves.nextWaveAtTick = tick + 751
                announceHugeWave(world)
            }
            if (nextIsFlag && waves.hugeWaveAnnounced) {
                if (tick === waves.nextWaveAtTick - 726) emitServerEvent(world.resources.get(EventQueueResource), 'hugeWaveSound', {})
                // Board::UpdateZombieSpawning bursts the music with 700 of the countdown left for the night tune and 400 for the
                // others; the client keeps the one for its tune.
                const countdown = waves.nextWaveAtTick - 1 - tick
                if (countdown === 700 || countdown === 400) emitServerEvent(world.resources.get(EventQueueResource), 'musicBurst', { countdown })
            }
            // Board::UpdateZombieSpawning: 5 ticks before a wave; a flag wave's as its huge wave countdown ends.
            if (tick >= waves.nextWaveAtTick - (nextIsFlag ? 1 : 5)) nextWaveComing(world, nextIsFlag)
            if (tick < waves.nextWaveAtTick) return

            const wave = waves.plan[waves.index], random = world.resources.get(RandomResource)
            const spawn = (typeId: string): number[] => addZombie(world, definitions, typeId, { wave: waves.index })
            // Board::SpawnZombieWave: a bobsled team comes only while there is ice far enough in for it (CanAddBobSled);
            // in its place, its `withoutIce`.
            const zombieIds = wave.zombies.flatMap(typeId => {
                const bobsled = definitions.zombies[typeId].bobsled
                return bobsled && !iceReaches(world, bobsled.ice.waveX)
                    ? Array.from({ length: bobsled.withoutIce.count }, () => spawn(bobsled.withoutIce.zombie)).flat() : spawn(typeId)
            })
            waves.index++
            // Board::SpawnZombieWave: after the last wave every grave on the lawn opens, not only the level's own, and the pool.
            if (waves.index === waves.plan.length && level.definition.graveZombies?.length) waves.graveRiseAtTick = tick + 200
            waves.zombieIds = zombieIds
            waves.healthToNextWave = (0.5 + random.nextFloat() * 0.15) * waveHealth(world, zombieIds)
            waves.nextWaveAtTick = tick + (waves.plan[waves.index]?.flagWave ? 4500
                : NEXT_WAVE_DELAY_TICKS + random.integer(0, NEXT_WAVE_DELAY_RANGE_TICKS - 1))
            waves.hugeWaveAnnounced = false
            waves.accelerateAtTick = tick + EARLY_WAVE_CHECK_TICKS
        },
    }
}

/** Board::RowCanHaveZombieType: the first waves send no zombie down a pool row (mCurrentWave < 5). */
const POOL_ROW_WAVE = 5

/**
 * Board::RowCanHaveZombieType: whether the wave due sends a zombie down a row. Down a pool row it sends those of
 * `spawn.poolRows` alone, once the first waves are over. A lawn with no water has a dancer only in a row with a row for
 * each of its troupe: the dancing zombie with one on either side. A bobsled team comes only down a row with ice of the
 * zombies' (mIceTimer).
 */
function rowTakes(world: World, waves: WaveState, { spawn, dance, bobsled }: ZombieDefinition, row: number): boolean {
    const { definition: { activeRows }, terrain } = world.resources.get(LevelStateResource)
    if (isPoolRow(terrain, row)) return spawn.poolRows === 'only' || !!spawn.poolRows && waves.index >= POOL_ROW_WAVE
    if (spawn.poolRows === 'only') return false
    if (bobsled && !iceTrail(world, row, 'zombies')) return false
    return !dance?.lead || hasWater(terrain) || dance.lead.troupe.every(place => activeRows.includes(row + place.row))
}

/**
 * Board::AddZombie (AddZombieInRow): a zombie comes on, and those it brings with it (a bobsled team's riders), all their
 * ids, on `team`'s side. In `row`, or without one in a row picked as for a wave's (PickRowForNewZombie; the level's one
 * row if it has one). At the lawn's right end, a flag wave's further back (`wave`: the wave it comes with, mFromWave;
 * without one it is summoned, ZOMBIE_WAVE_DEBUG, as the original's debug keys add theirs). Or put down in `column`
 * (Challenge::IZombiePlaceZombie): 30 left of the cell, one on the plants' side `facingRightOffsetX` further, with no
 * start drawn (the original's is overwritten at once); over water as it would be on its ticks (zombieOverWater by its
 * Zombie.poolProbe, checkForPool's) it goes straight into it (putInWater) first, so that it is put down in it, and it
 * stands as its kind stands put down (Zombie.putDown: a bobsled team on its sled).
 */
export function addZombie(world: World, definitions: GameplayDefinitions, typeId: string,
    { row, column, wave, team = 'zombies' }: { row?: number, column?: number, wave?: number, team?: Team } = {}): number[] {
    const { board, terrain, definition: { activeRows } } = world.resources.get(LevelStateResource), waves = world.resources.get(WaveResource)
    const zombie = definitions.zombies[typeId], random = world.resources.get(RandomResource)
    const at = row ?? (activeRows.length === 1 ? activeRows[0] : pickWaveRow(world, waves, zombie, team))
    const x = column === undefined ? pickZombieSpawnX(zombie, random, wave !== undefined && waves.plan[wave].flagWave)
        : cellPosition(board, at, column).x - 30 + (team === 'plants' ? zombie.facingRightOffsetX ?? 0 : 0)
    const entityId = spawnZombie(world, definitions, typeId, at, x, zombieRowY(board, at), { team })
    if (column !== undefined) {
        const placed = world.zombies.get(entityId)!
        if (zombieOverWater(board, terrain, { poolProbe: placed.poolProbe() }, team, at, Math.trunc(x))) putInWater(world, placed, random)
        placed.putDown(world)
    }
    emitServerEvent(world.resources.get(EventQueueResource), 'zombieSpawned', { entityId, typeId, row: at, ...(wave === undefined ? {} : { wave }) })
    return [entityId, ...(world.zombies.get(entityId)?.followers ?? []).filter(follower => follower !== null)]
}

/**
 * Board::PickRowForNewZombie: a row for a wave's zombie, of those that take it (rowTakes), smoothing out the last two
 * picks of each (TodPickFromSmoothArray) and sparing one whose mower has just gone off. A row that does not take it keeps
 * its picks as they are. With none that does, the last row, as the original's pick runs on to its end. A rake waiting
 * for its first zombie draws one of `team` into its row if that row takes it (attractingRake), which then waits for it
 * to come (GRIDITEM_STATE_RAKE_WAITING); the row counts as picked (TodUpdateSmoothArrayPick), among the rows that take
 * this zombie, where the original counts among those that took the last one it picked.
 */
function pickWaveRow(world: World, waves: WaveState, zombie: ZombieDefinition, team: Team): number {
    const states = waves.rowPicks!
    const weights = states.map((state): number => {
        if (!rowTakes(world, waves, zombie, state.row)) return 0
        const sinceMower = waves.index - (state.mowedAtWave ?? -100)
        return sinceMower <= 1 ? 0.01 : sinceMower <= 2 ? 0.5 : 1
    })
    const total = weights.reduce((sum, weight) => sum + weight, 0)
    const adjusted = states.map((state, index) => {
        if (!weights[index]) return 0
        const weight = weights[index] / total
        const expected = 1 / weight
        const factor = (1 + (state.lastPicked + 1 - expected) / expected * 2) * 0.75
            + (1 + (state.secondLastPicked + 1 - expected * 2) / (expected * 2) * 2) * 0.25
        return weight * Math.max(0.01, Math.min(100, factor))
    })
    const rake = attractingRake(world, team)
    const drawn = rake ? states.find((state, index) => state.row === rake.row && weights[index]) : undefined
    let picked = drawn ?? states[states.length - 1]
    if (rake && drawn) rake.state = 'waiting'
    else {
        let roll = world.resources.get(RandomResource).nextFloat() * adjusted.reduce((sum, weight) => sum + weight, 0)
        for (let index = 0; index < states.length; index++) {
            if (!weights[index]) continue
            picked = states[index]
            roll -= adjusted[index]
            if (roll <= 0) break
        }
    }
    for (const [index, state] of states.entries()) if (weights[index]) { state.lastPicked++; state.secondLastPicked++ }
    picked.secondLastPicked = picked.lastPicked
    picked.lastPicked = 0
    return picked.row
}
