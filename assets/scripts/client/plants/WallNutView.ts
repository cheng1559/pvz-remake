import { modResources } from '@/client/content/ModResources'
import type { SpriteFrame } from 'cc'
import { damageIndex } from '@/shared/content/gameplay'
import type { PlantSnapshot, WorldSnapshot } from '@/shared/protocol/index'
import { PlantView } from './PlantView'

export class WallNutView extends PlantView {
    /** The cracks its face shows; none before the first sync, so a nut found cracked (a save) does not puff. */
    private crackStage = -1
    private cracks?: readonly SpriteFrame[]

    async initialize(): Promise<void> {
        await super.initialize()
        const faces = this.presentation.crackedFaces
        if (faces) this.cracks = await Promise.all(faces.map(id => modResources.sprite(id)))
    }

    protected onBoard(plant: PlantSnapshot, world: WorldSnapshot): void {
        super.onBoard(plant, world)
        this.syncCracks(plant)
    }

    /** Plant::AnimateNuts: the face takes a cracked sprite under two thirds of its health and another under a third, with a puff. */
    protected syncCracks(plant: PlantSnapshot): void {
        const stage = damageIndex(plant.health, plant.maxHealth)
        if (stage === this.crackStage) return
        const face = this.presentation.parts?.face
        if (!face || !this.cracks) throw new Error(`${plant.typeId} needs parts.face and crackedFaces for its cracks`)
        this.body.setTrackSpriteOverride(face, stage === 0 ? null : this.cracks[stage - 1])
        if (this.crackStage >= 0 && stage > this.crackStage && this.context.stage) {
            this.particle('pvz:wallnuteatlarge', plant.x + 40, plant.y + this.crumbY(), this.context.stage.plantOrder(plant) + 4, this.tint)
        }
        this.crackStage = stage
    }

    /** Plant::AnimateNuts: how far down from its corner it crumbles as it cracks. */
    protected crumbY(): number {
        return 10
    }
}
