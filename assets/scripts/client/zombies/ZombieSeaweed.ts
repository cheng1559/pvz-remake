import type { Node } from 'cc'
import { ParticlePlayer } from '@/client/particle/ParticlePlayer'
import type { ReanimPlayer } from '@/client/reanim/ReanimPlayer'
import type { EntityAttachments } from '@/client/view/EntityAttachments'
import { uiNode } from '@/client/view/uiNode'
import type { ZombiePresentationDefinition } from '@/shared/content/presentation'

/**
 * Zombie::RiseFromGrave's seaweed on a zombie that came up out of water (ZombieSnapshot.seaweed): a PARTICLE_ZOMBIE_SEAWEED
 * on each part its presentation has one on (`seaweed`), going with the part, drawn right after it and cut off as it is, for
 * as long as the part shows. No save keeps them: the zombie brings them back, each as it was.
 */
export class ZombieSeaweed {
    private readonly pieces: Node[]
    /** The clip its body was on as the pieces were last put after its parts. */
    private clip: string | null = null

    constructor(private readonly places: NonNullable<ZombiePresentationDefinition['seaweed']>, player: ReanimPlayer, attachments: EntityAttachments, entityId: number) {
        this.pieces = places.map((_place, index) => {
            const node = uiNode({ name: 'Seaweed', parent: player.node }).node
            ParticlePlayer.spawn({ parent: node, id: 'pvz:zombie_seaweed', x: 0, y: 0, seed: (entityId * places.length + index) >>> 0, unsaved: true })
            attachments.add(node)
            return node
        })
    }

    /** The body as it is drawn this frame: each piece where its part is (Reanimation::AttachParticleToTrack), or not at all. */
    sync(player: ReanimPlayer): void {
        // Another clip keeps what is drawn after a part only while it has the part.
        const changed = player.loadedId !== this.clip
        this.clip = player.loadedId
        for (let index = 0; index < this.places.length; index++) {
            const { track, x, y } = this.places[index], piece = this.pieces[index], at = player.trackPoint(track, x, y)
            piece.active = !!at
            if (changed && player.trackIds.includes(track)) player.drawAfterTrack(piece, track)
            if (at) piece.setPosition(at.x, at.y)
        }
    }
}
