import { SNORKEL_CLIPS, ZOMBIE_BODY_LAYER } from '@/shared/content/gameplay'
import { dived, DIVE, type ZombieSink } from '@/shared/content/hitRects'
import type { ZombiePresentationDefinition } from '@/shared/content/presentation'
import type { ZombieSnapshot } from '@/shared/protocol/index'
import { type ShownZombie, ZombieView } from './ZombieView'

/** Before the water cuts it in its jump, nothing of it is cut off (CLIP_HEIGHT_OFF): a line far below it. */
const UNCUT = -1000

/**
 * The snorkel zombie (Snorkel): its animation is all there is to it in water, with its own water round it, which is
 * drawn whole and untinted (Zombie::SetupWaterTrack) and takes the place of any other zombie's foam; jumping in, it is
 * drawn as far up as its jump has it, and a splat on it under the water lies lower. Its own (Snorkel.snapshotOwn): `phase`.
 */
export class SnorkelView extends ZombieView {
    /** The water of its own animation (ZombieParts.pool's `water`), which it has without a ducky tube. */
    protected poolParts(_zombie: ShownZombie): ZombiePresentationDefinition['parts']['pool'] {
        return this.presentation.parts.pool
    }

    /** Zombie::UpdateZombieSnorkel: leaping out of the water, it takes its walk at once (StartWalkAnim(0)). */
    protected bodyBlend(zombie: ShownZombie): number {
        return this.bodyClip === SNORKEL_CLIPS.under && (zombie as ZombieSnapshot).own?.phase === 'land' ? 0 : super.bodyBlend(zombie)
    }

    /** Jumping in (Zombie::GetDrawPos, PHASE_SNORKEL_INTO_POOL), as its jump has it; otherwise as any zombie. */
    protected sinkOf(zombie: ShownZombie): ZombieSink | undefined {
        const part = this.divePart(zombie)
        return part === undefined ? super.sinkOf(zombie) : dived(part)
    }

    /** Jumping in, it is drawn whole until the water cuts it. */
    protected drawnSink(zombie: ShownZombie): ZombieSink | undefined {
        const part = this.divePart(zombie), sink = this.sinkOf(zombie)
        return sink && part !== undefined && part < DIVE.cut ? { sunk: sink.sunk, hidden: UNCUT } : sink
    }

    /** Projectile::DoImpact (PHASE_SNORKEL_WALKING_IN_POOL): swimming under the water, a splat on it lies its `swimSplatDrop` lower. */
    splatDrop(zombie: ShownZombie): number {
        return (zombie as ZombieSnapshot).own?.phase === 'swimming' ? this.presentation.swimSplatDrop ?? 0 : 0
    }

    /** How far through its jump into the water it is, on the board; none when it is not in it (it is in the air only then). */
    private divePart(zombie: ShownZombie): number | undefined {
        const body = zombie.animations?.[ZOMBIE_BODY_LAYER]
        if (!this.context.stage || zombie.state !== 'airborne' || !body) return undefined
        const clip = this.context.content.definitions.zombies[(zombie as ZombieSnapshot).typeId].animation.clips[body.clip]
        return Math.min(1, body.time / clip.frames)
    }
}
