import type { StageEvent } from '@/client/level/LevelStage'
import { SoundSystem, type SoundEffect } from '@/client/sound/SoundSystem'
import { playRemains } from './remains'

/** A splash's size, and how its REANIM_SPLASH and PARTICLE_PLANTING_POOL lie, down from where a zombie stands in its row. */
export interface SplashLook { y: number, particleY: number, scaleX: number, scaleY: number }

/** Zombie::PoolSplash's: what goes into water or comes out of it. */
export const POOL_SPLASH: SplashLook = { y: 78, particleY: 120, scaleX: 0.8, scaleY: 0.8 }

/** Zombie::UpdateZombieDolphinRider's: a jump's end in water, about the middle of where it lands. */
export const JUMP_SPLASH: SplashLook = { y: 73, particleY: 115, scaleX: 1.2, scaleY: 0.8 }

/** Where the middle of REANIM_SPLASH is in it: PoolSplash's, at four fifths of its size, is 37 right of where it is put, 60 right of the zombie. */
const SPLASH_MIDDLE = 37 / 0.8

/**
 * Zombie::PoolSplash: REANIM_SPLASH and PARTICLE_PLANTING_POOL about board `x`, for a zombie at `y` (its mY), heard as
 * `sound` (a foley), among what is drawn with `entityId`.
 */
export function waterSplash(stage: Parameters<StageEvent>[0], look: SplashLook, sound: SoundEffect, x: number, y: number, order: number, entityId: number): void {
    void SoundSystem.play(sound, { foley: true })
    stage.particle('pvz:plantingpool', x, y + look.particleY, order)
    playRemains(stage, 'PoolSplash', 'pvz:splash', x - SPLASH_MIDDLE * look.scaleX, y + look.y, order, entityId, { scaleX: look.scaleX, scaleY: look.scaleY })
}
