import type { GameSystem } from '@/server/state/World'
import type { GameplayDefinitions, PlantDefinition } from '@/shared/content/gameplay'
import { type AnimationRandom, framePosition, playLayers, startLayer } from '@/shared/content/animation'
import { blinkPhaseStarted, endBlink, startPlantLayers, stepPlantAnimation } from '@/shared/content/plantAnimation'
import { LevelStateResource, RandomResource } from '../state/resources'
import type { Plant } from './Plant'
import { plantsInPlay } from '../level/lawn'
import { plantPace, plantSkipsTick } from './chill'

/**
 * A plant's animation is the server's, as a zombie's is: what each of its layers plays and how far into it
 * (Plant.animations), from the plant's definition (PlantDefinition.animation). A view only shows it, so what follows
 * from the animation (where a pea shooter's mouth is as it sways) is the same for everyone.
 */

/**
 * Plant::PlantInitialize: every layer starts its clip, an asleep plant's taking the place of its own, and the first
 * blink is counted down to; then its kind starts what it plays of its own (Plant.animationStarted: a fuse lit as it goes
 * down plays its `fuse` state's clips, Plant::UpdateDoomShroom's anim_explode at 23 on its first update, past its idle;
 * the cherry bomb's own clip is already its explode).
 */
export function startPlantAnimations(plant: Plant, definition: PlantDefinition, asleep: boolean, random: AnimationRandom): void {
    const animation = definition.animation
    if (!animation) return
    startPlantLayers(animation, plant, { ...animation.layers, ...(asleep ? animation.asleep : undefined) }, random)
    plant.animationStarted(asleep, random)
}

/** Plant::FindTargetAndFire: the plant starts a shot, so its blink ends and these `layers` of it play their firing clips from the start. */
export function firePlantAnimation(plant: Plant, definition: PlantDefinition, layers: readonly string[], random: AnimationRandom): void {
    const animation = definition.animation
    if (!animation || !plant.animations) return
    endBlink(plant)
    playLayers(animation, plant, Object.fromEntries(layers.map(layer => [layer, animation.fire![layer]])), random)
}

/**
 * Plant::SetSleeping: the plant falls asleep or wakes in play (the time turned to day or night). Its layers play the
 * asleep clips in place of their own (the Zs over it), or their own again with its kind's phase's (a grown sun-shroom
 * Plant::SetSleeping plays anim_bigidle for), each from the start; a layer without a clip there goes. The view blends
 * into them (Reanimation::StartBlend(20): a plant's clips blend in 0.2 seconds).
 */
export function sleepingPlantAnimation(plant: Plant, definition: PlantDefinition, asleep: boolean, random: AnimationRandom): void {
    const animation = definition.animation
    if (!animation || !plant.animations) return
    const phase = plant.animationPhase()
    const clips = asleep ? animation.asleep ?? {} : { ...animation.layers, ...(phase === undefined ? undefined : animation.phases?.[phase]) }
    for (const [layer, clip] of Object.entries(clips)) {
        if (clip === null) delete plant.animations[layer]
        else plant.animations[layer] = startLayer(animation, plant, clip, random)
    }
}

/** The plant came to a phase of its kind: its layers play that phase's clips, and a plant that blinks from then on counts down to its first. */
export function plantPhaseAnimation(plant: Plant, definition: PlantDefinition, phase: string, random: AnimationRandom): void {
    const animation = definition.animation
    if (!animation || !plant.animations) return
    playLayers(animation, plant, animation.phases?.[phase], random)
    blinkPhaseStarted(animation, plant, phase, random)
}

/**
 * Where a part of the plant is now: the track of the clip the layer plays, between two of its frames. A loop comes
 * round after the clip's frames, holding its last for the one before the first. A clip without the track has the part
 * at the plant's own place.
 */
export function plantTrackPoint(plant: Plant, definition: PlantDefinition, layer: string, track: string): { x: number, y: number } {
    const state = plant.animations?.[layer], clip = state && definition.animation?.clips[state.clip], points = clip?.tracks?.[track]
    if (!state || !clip || !points) return { x: 0, y: 0 }
    const last = points.length - 1, time = framePosition(clip, state.time)
    const from = Math.min(last, Math.floor(time)), to = Math.min(last, from + 1), part = time - from
    return { x: points[from].x + (points[to].x - points[from].x) * part, y: points[from].y + (points[to].y - points[from].y) * part }
}

/** Runs after the plants acted (Plant::Update ends with Animate and UpdateReanim): a clip started this tick moves on at once. */
export function createPlantAnimationSystem(definitions: GameplayDefinitions): GameSystem {
    return {
        id: 'pvz:plant-animation',
        run({ world }) {
            const level = world.resources.get(LevelStateResource)
            if (level.result === 'lost' || level.paused) return
            const random = world.resources.get(RandomResource)
            for (const plant of plantsInPlay(world)) {
                const definition = definitions.plants[plant.typeId], animation = definition.animation
                if (!animation || !plant.animations) continue
                stepPlantAnimation(animation, plant, random, {
                    // A chilled plant animates at half its rate, and counts down to its blink every other tick.
                    slowed: () => plantPace(plant),
                    chewed: plant.recentlyEatenCounter > 0,
                    // Plant::UpdateBlink: an asleep plant's blink waits.
                    blinkWaits: plantSkipsTick(plant) || plant.asleep(world),
                    phase: plant.animationPhase(),
                    blinkMisses: plant.blinkMisses(),
                })
            }
        },
    }
}
