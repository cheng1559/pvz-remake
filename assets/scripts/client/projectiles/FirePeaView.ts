import type { StageEvent } from '@/client/level/LevelStage'
import { playRemains } from '@/client/level/remains'
import { SoundSystem } from '@/client/sound/SoundSystem'
import { mirrorX } from '@/shared/content/teams'
import { ProjectileView } from './ProjectileView'

/** A fire pea (FirePea): what it burns is seen and heard as its own event. Its own: nothing. */
export class FirePeaView extends ProjectileView {
    /** Projectile::DoImpact and PlayImpactSound for a fireball that splashes: FOLEY_IGNITE, whatever what it hit wears, and a flame, one above it. */
    static readonly burst: StageEvent = (stage, event) => {
        const { typeId, x, y, row, projectileId, team } = event.data
        if (typeof typeId !== 'string' || typeof x !== 'number' || typeof y !== 'number' || typeof row !== 'number' || typeof projectileId !== 'number') return
        const burst = stage.content.presentation.projectiles[typeId]?.burst, hitbox = stage.content.definitions.projectiles[typeId]?.hitbox
        if (!burst || !hitbox) return
        void SoundSystem.playSounds(burst.sounds)
        const offsetX = mirrorX(burst.x, 2 * hitbox.x + hitbox.width, team === 'zombies')
        playRemains(stage, 'FireBurst', burst.clip, x + offsetX, y + burst.y, stage.projectileOrder(typeId, row) + 1, projectileId,
            { scaleX: burst.scaleX, scaleY: burst.scaleY })
    }
}
