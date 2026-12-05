import type { StageEvent } from '@/client/level/LevelStage'
import { SoundSystem, type SoundEffect } from '@/client/sound/SoundSystem'
import { playRemains } from './remains'

/**
 * A splash's width, and how its REANIM_SPLASH and PARTICLE_PLANTING_POOL lie, down from where a zombie stands in its row.
 * `width`: how many times as wide as the plain splash it is, as tall (splashScale). `right`: how far right of the middle
 * its REANIM_SPLASH is put, where the original does not put it there.
 */
export interface SplashLook { y: number, particleY: number, width: number, right?: number }

/** Zombie::PoolSplash's: what goes into water or comes out of it, the plain splash. */
export const POOL_SPLASH: SplashLook = { y: 78, particleY: 120, width: 1 }

/** Zombie::UpdateZombieDolphinRider's: a jump's end in water, about the middle of where it lands, half as wide again. */
export const JUMP_SPLASH: SplashLook = { y: 73, particleY: 115, width: 1.5 }

/**
 * Zombie::UpdateZombieSnorkel's: a jump into water from the bank, as wide. Its PARTICLE_PLANTING_POOL is 10 left of the
 * zombie and its REANIM_SPLASH 47 left of it, 18.5 right of where a splash that wide about the other would be.
 */
export const DIVE_SPLASH: SplashLook = { ...JUMP_SPLASH, right: 18.5 }

/**
 * Where the middle of REANIM_SPLASH is in the plain splash: 37 right of where it is put, 60 right of the zombie
 * (PoolSplash). One `width` times as wide has it `width` times as far.
 */
const SPLASH_MIDDLE = 37

/**
 * REANIM_SPLASH's size for a splash `width` times as wide as the plain one: the original's are all at four fifths of
 * theirs up and down, the plain one across too, a jump's end in water and a mower's at 1.2.
 */
const splashScale = (width: number) => ({ scaleX: width * 4 / 5, scaleY: 4 / 5 })

/**
 * LawnMower::Update's and UpdatePool's: a mower at board (`x`, `y`) going into water or out of it, turned round (`mirrored`)
 * within its width of 50: REANIM_SPLASH where it is, PARTICLE_PLANTING_POOL 50 right of that and `particleY` down.
 */
export function mowerSplash(stage: Parameters<StageEvent>[0], x: number, y: number, particleY: number, mirrored: boolean, order: number, entityId: number): void {
    const { width } = JUMP_SPLASH
    stage.particle('pvz:plantingpool', mirrored ? x : x + 50, y + particleY, order)
    playRemains(stage, 'MowerSplash', 'pvz:splash', mirrored ? x + 50 - 2 * SPLASH_MIDDLE * width : x, y + 25, order, entityId, splashScale(width))
}

/**
 * Zombie::PoolSplash: REANIM_SPLASH and PARTICLE_PLANTING_POOL about board `x`, for a zombie at `y` (its mY), heard as
 * `sound` (a foley), among what is drawn with `entityId`.
 */
export function waterSplash(stage: Parameters<StageEvent>[0], look: SplashLook, sound: SoundEffect, x: number, y: number, order: number, entityId: number): void {
    void SoundSystem.play(sound, { foley: true })
    stage.particle('pvz:plantingpool', x, y + look.particleY, order)
    playRemains(stage, 'PoolSplash', 'pvz:splash', x - SPLASH_MIDDLE * look.width + (look.right ?? 0), y + look.y, order, entityId, splashScale(look.width))
}
