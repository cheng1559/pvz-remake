import { WallNutView } from './WallNutView'

/** A tall-nut: a wall-nut that crumbles as much higher as it is (Plant::AnimateNuts). */
export class TallNutView extends WallNutView {
    protected crumbY(): number {
        return super.crumbY() - 32
    }
}
