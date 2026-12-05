import type { StageEvent } from '@/client/level/LevelStage'
import { SoundSystem } from '@/client/sound/SoundSystem'
import { animateCurveFloat } from '@/shared/content/animation'
import { ZOMBIE_BODY_LAYER, type ZombieDefinition, ZOMBONI_CLIPS } from '@/shared/content/gameplay'
import { zomboniSpeed } from '@/shared/content/zombieAnimation'
import { mirrorX, ZOMBIE_WIDTH } from '@/shared/content/teams'
import type { WorldSnapshot, ZombieSnapshot } from '@/shared/protocol/index'
import { type ShownZombie, ZombieView } from './ZombieView'

/** Zombie::UpdateReanim: how far through its clip with popped tires it starts to shake, more and more to its end. */
const POPPED_SHAKE_FROM = 0.7

/**
 * The zomboni (Zomboni): its body shows its damage as any that does (`bodyDamage`), the worst of it once its tires have
 * popped (ZamboniDeath), when it smokes on one of its two clips; it shakes as it runs down and before it blows up; its
 * events are its popped tire and its blowing up.
 */
export class ZomboniView extends ZombieView {
    /** Its kind's own definition field. */
    private get zomboni(): ZombieDefinition['zomboni'] {
        return this.context.content.definitions.zombies[this.typeId].zomboni
    }

    protected bodyStage(zombie: ShownZombie): number {
        return zombie.state === 'dying' ? 2 : super.bodyStage(zombie)
    }

    protected smokes(zombie: ShownZombie): boolean {
        // Its first clip with popped tires smokes (anim_wheelie1).
        return super.smokes(zombie) || zombie.state === 'dying' && zombie.animations?.[ZOMBIE_BODY_LAYER]?.clip === ZOMBONI_CLIPS.popped
    }

    private shakenTick?: number

    /** Zombie::UpdateReanim: it is drawn up to `shake` px off each way, anew each tick. */
    protected onBoard(zombie: ZombieSnapshot, world: WorldSnapshot): void {
        super.onBoard(zombie, world)
        if (world.gameplayTick === this.shakenTick) return
        this.shakenTick = world.gameplayTick
        const by = this.shake(zombie), { x, y } = this.root.position
        if (by > 0) this.root.setPosition((Math.random() * 2 - 1) * by, (Math.random() * 2 - 1) * by)
        else if (x !== 0 || y !== 0) this.root.setPosition(0, 0)
    }

    /**
     * Zombie::UpdateReanim: running down (below ZombieDefinition.zomboni's `failingHealth`) it shakes by a pixel; with
     * popped tires by none until POPPED_SHAKE_FROM of its clip, then by more up to a pixel at its end (CURVE_EASE_OUT),
     * and so until it blows up.
     */
    protected shake(zombie: ShownZombie): number {
        if (zombie.state !== 'dying') return zombie.health < (this.zomboni?.failingHealth ?? 0) ? 1 : 0
        const body = zombie.animations?.[ZOMBIE_BODY_LAYER], clip = body && this.animation.clips[body.clip]
        return clip ? animateCurveFloat(POPPED_SHAKE_FROM, 1, body.time / clip.frames, 0, 1, 'ease-out') : 0
    }

    /** It drives into the house as slowly as it does near it: its speed where it stops slowing (ZombieDefinition.zomboni). */
    protected glided(ticks: number): number | undefined {
        const speed = this.zomboni?.speed
        return speed ? ticks * zomboniSpeed(speed, speed.untilX) : undefined
    }

    /** Its `look` as an event of it has it: heard, and its particle from where it is, one above it; its `highEffect` when `high`. */
    private static burst(look: 'popped' | 'explosion'): StageEvent {
        return (stage, event) => {
            const { x, y, row, typeId } = event.data
            if (typeof x !== 'number' || typeof y !== 'number' || typeof row !== 'number' || typeof typeId !== 'string') return
            const shown = stage.content.presentation.zombies[typeId]?.[look]
            if (!shown) return
            const mirrored = event.data.team === 'plants', high = event.data.high === true && 'highEffect' in shown ? shown.highEffect : undefined
            void SoundSystem.playSounds(shown.sounds)
            stage.particle(high ?? shown.effect, x + mirrorX(shown.x, ZOMBIE_WIDTH, mirrored), y + shown.y, stage.zombieOrder(row, typeId) + 1, undefined, mirrored)
        }
    }

    /** Zombie::ZamboniDeath on spikes: FOLEY_TIRE_POP and PARTICLE_ZAMBONI_TIRE. */
    static readonly popped: StageEvent = ZomboniView.burst('popped')

    /** Zombie::ZamboniDeath: PARTICLE_ZAMBONI_EXPLOSION (the other after anim_wheelie2) and FOLEY_EXPLOSION. */
    static readonly exploded: StageEvent = ZomboniView.burst('explosion')
}
