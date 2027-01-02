import { DOLPHIN_CLIPS, type Rect, ZOMBIE_BODY_LAYER, ZOMBIE_CLIPS } from '@/shared/content/gameplay'
import { dolphinRects, dolphinSink, type ZombieSink } from '@/shared/content/hitRects'
import type { ZombiePresentationDefinition } from '@/shared/content/presentation'
import { DOLPHIN_PHASES, type DolphinPhase } from '@/shared/content/zombieStates'
import type { ZombieSnapshot } from '@/shared/protocol/index'
import { oneOf } from '@/shared/validate'
import type { StageEvent } from '@/client/level/LevelStage'
import { SoundSystem } from '@/client/sound/SoundSystem'
import { type ShownZombie, UNCUT, ZombieView } from './ZombieView'

/**
 * Zombie::GetDrawPos: riding, its body is drawn 70 further right, in its dolphin's jump as much more as it is up (mAltitude);
 * swimming without its dolphin, and dying so, 50 lower.
 */
const RIDE_SHIFT = 70, SWIM_DROP = 50

/**
 * The dolphin rider (DolphinRider): its animation is all there is to it in water, with its own water round it (its whitewater
 * and its dolphin in the water), drawn whole and untinted (Zombie::SetupWaterTrack), in place of any other zombie's foam. It
 * is drawn where its phase has it (Zombie::GetDrawPos, turned round on the plants' side), cut off by the water as its rects are
 * (dolphinSink), and a splat on it swimming lies lower. Its own (DolphinRider.snapshotOwn): `phase`.
 */
export class DolphinRiderView extends ZombieView {
    /** The water of its own animation (ZombieParts.pool's `water`), which it has without a ducky tube. */
    protected poolParts(_zombie: ShownZombie): ZombiePresentationDefinition['parts']['pool'] {
        return this.presentation.parts.pool
    }

    /**
     * Zombie::PlayZombieReanim's blend: into its jump in, its eat and its death, and back from its eat to its swim
     * (StartWalkAnim(20)); it takes any other clip at once.
     */
    protected bodyBlend(zombie: ShownZombie): number {
        const to = zombie.animations[ZOMBIE_BODY_LAYER]?.clip
        const blends = to === DOLPHIN_CLIPS.dive || to === ZOMBIE_CLIPS.eat || to === ZOMBIE_CLIPS.waterDeath
            || to === ZOMBIE_CLIPS.swim && this.bodyClip === ZOMBIE_CLIPS.eat
        return blends ? super.bodyBlend(zombie) : 0
    }

    /** Zombie::GetDrawPos: riding RIDE_SHIFT further right, in its dolphin's jump as much more as it is up; swimming SWIM_DROP lower. */
    protected bodyShift(zombie: ShownZombie): { x: number, y: number } | undefined {
        const phase = this.phase(zombie)
        if (phase === 'riding') return { x: RIDE_SHIFT, y: 0 }
        if (phase === 'jumping') return { x: RIDE_SHIFT - (zombie.sunk ?? 0), y: 0 }
        return phase === 'swimming' ? { x: 0, y: SWIM_DROP } : undefined
    }

    /** Its rects as the server's (DolphinRider.sink): where nothing cuts it, they lose nothing. */
    protected sinkOf(zombie: ShownZombie): ZombieSink | undefined {
        const sink = this.riderSink(zombie)
        if (sink === null) return super.sinkOf(zombie)
        return sink && { sunk: sink.sunk, hidden: sink.hidden ?? 0 }
    }

    /** Its body rect as its phase has it (dolphinRects: DolphinRider.bodyRect). */
    protected bodyRect(zombie: ZombieSnapshot): Rect {
        return dolphinRects(this.context.content.definitions.zombies[zombie.typeId], this.phase(zombie)).body
    }

    /** Its attack rect as its phase has it (dolphinRects: DolphinRider.attackRect). */
    protected attackRect(zombie: ZombieSnapshot): Rect {
        return dolphinRects(this.context.content.definitions.zombies[zombie.typeId], this.phase(zombie)).attack
    }

    /** Where nothing cuts it (CLIP_HEIGHT_OFF), it is drawn whole. */
    protected drawnSink(zombie: ShownZombie): ZombieSink | undefined {
        const sink = this.riderSink(zombie)
        if (sink === null) return super.drawnSink(zombie)
        return sink && { sunk: sink.sunk, hidden: sink.hidden ?? UNCUT }
    }

    /** Projectile::DoImpact (PHASE_DOLPHIN_WALKING_IN_POOL): swimming, a splat on it lies its `swimSplatDrop` lower. */
    splatDrop(zombie: ShownZombie): number {
        return this.phase(zombie) === 'swimming' ? this.presentation.swimSplatDrop ?? 0 : 0
    }

    /** Plant::UpdateTanglekelp: riding, the vines lie where its `grabbed` has them; otherwise where any zombie's do. */
    protected grabbedAt(zombie: ShownZombie): { x: number, y: number } | undefined {
        return this.phase(zombie) === 'riding' ? super.grabbedAt(zombie) : undefined
    }

    /** What it does; with its dolphin on land off the board, where none says. */
    private phase(zombie: ShownZombie): DolphinPhase {
        return this.own(zombie, 'phase', (value, name) => oneOf(value, DOLPHIN_PHASES, name)) ?? 'land'
    }

    /** On the board, not rising, how its phase cuts it off (dolphinSink); null where it is as any zombie. */
    private riderSink(zombie: ShownZombie): ReturnType<typeof dolphinSink> | null {
        const body = zombie.animations?.[ZOMBIE_BODY_LAYER]
        if (!this.context.stage || zombie.riseTicks || !body) return null
        const clip = this.context.content.definitions.zombies[zombie.typeId].animation.clips[body.clip]
        return dolphinSink(this.phase(zombie), clip ? Math.min(1, body.time / clip.frames) : 0, zombie as ZombieSnapshot)
    }

    /** Zombie::UpdateZombieDolphinRider: its dolphin jumps (`dolphinJumped`), heard as its presentation's `jumpSounds`. */
    static readonly jumped: StageEvent = (stage, event) => {
        void SoundSystem.playSounds(stage.content.presentation.zombies[String(event.data.typeId)]?.jumpSounds)
    }
}
