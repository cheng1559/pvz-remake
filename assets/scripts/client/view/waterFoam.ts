import type { Node } from 'cc'
import type { Content } from '@/client/level/LevelStage'
import { clipNamed } from '@/client/reanim/clips'
import { ReanimPlayer } from '@/client/reanim/ReanimPlayer'
import { TICKS_PER_SECOND } from '@/shared/content/animation'
import { uiNode } from './uiNode'

/** The presentation's clip of the plain swimmer's foam alone (its swim's Zombie_whitewater), for what else stands in water. */
const FOAM_CLIP = 'pvz:zombie-foam'

/** How far apart in its frames the foam of what is one entity apart is, so that things side by side do not foam as one. */
const FOAM_PHASE_TICKS = 37

/** Foam in `parent`, which loads by itself and stands still but for seekFoam. */
export function foamPlayer(parent: Node, content: Content): ReanimPlayer {
    const player = uiNode({ name: 'WaterFoam', parent }).node.addComponent(ReanimPlayer)
    const { reanimId } = clipNamed(content.presentation.clips, FOAM_CLIP)
    void player.load(reanimId).then(() => { if (player.isValid) player.pause() })
        .catch(error => console.error(`[Level] Failed to load ${reanimId}`, error))
    return player
}

/** Its frame at the level's `tick`, each entity's its own; false while it is still loading. */
export function seekFoam(foam: ReanimPlayer, tick: number, entityId: number): boolean {
    if (!foam.loadedId) return false
    foam.seek((tick + entityId * FOAM_PHASE_TICKS) / TICKS_PER_SECOND % foam.durationSeconds)
    return true
}
