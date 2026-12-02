import { EntityViewRegistry } from '@/client/content/EntityViewRegistry'
import { PlantView, type PlantViewContext } from './PlantView'
import { ShooterView } from './ShooterView'
import { ScaredyShroomView } from './ScaredyShroomView'
import { ProducerView } from './ProducerView'
import { SpikeweedView } from './SpikeweedView'
import { SquashView } from './SquashView'
import { SunShroomView } from './SunShroomView'
import { FusePlantView } from './FusePlantView'
import { JalapenoView } from './JalapenoView'
import { PotatoMineView } from './PotatoMineView'
import { ChomperView } from './ChomperView'
import { GraveBusterView } from './GraveBusterView'
import { HypnoShroomView } from './HypnoShroomView'
import { WallNutView } from './WallNutView'
import { TallNutView } from './TallNutView'
import { TangleKelpView } from './TangleKelpView'
import { ThreepeaterView } from './ThreepeaterView'
import { TorchwoodView } from './TorchwoodView'
import { BowlingNutView } from './BowlingNutView'

export class PlantViewRegistry extends EntityViewRegistry<PlantViewContext, PlantView> {
    constructor() {
        super((presentation, typeId) => presentation.plants[typeId] && (presentation.plants[typeId].view ?? 'plant'), context => context.plant.typeId)
        // Every plant is drawn by its animation, whatever its layers: one view shows them (`plant`, when its
        // presentation names none), and each kind of plant (PlantDefinition.kind, its server class) has its own view by
        // the same name, which adds what that kind does.
        const views: Record<string, typeof PlantView> = {
            plant: PlantView, shooter: ShooterView, threepeater: ThreepeaterView, scaredyshroom: ScaredyShroomView, producer: ProducerView, sunshroom: SunShroomView,
            fuse: FusePlantView, jalapeno: JalapenoView, potatomine: PotatoMineView, chomper: ChomperView, squash: SquashView, tanglekelp: TangleKelpView, spikeweed: SpikeweedView, torchwood: TorchwoodView, gravebuster: GraveBusterView,
            hypnoshroom: HypnoShroomView, wallnut: WallNutView, tallnut: TallNutView, bowlingnut: BowlingNutView,
        }
        for (const [kind, View] of Object.entries(views)) this.registerView(kind, View)
    }
}
