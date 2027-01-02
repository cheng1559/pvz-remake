import { EntityViewRegistry } from '@/client/content/EntityViewRegistry'
import { ZombieView, type ZombieViewContext } from './ZombieView'
import { BobsledView } from './BobsledView'
import { DancerView } from './DancerView'
import { DolphinRiderView } from './DolphinRiderView'
import { FlagZombieView } from './FlagZombieView'
import { NewspaperView } from './NewspaperView'
import { PoleVaulterView } from './PoleVaulterView'
import { SnorkelView } from './SnorkelView'
import { ZomboniView } from './ZomboniView'

/** The views of zombies, by the `view` of their presentation: `zombie` when it names none. A Mod's extends ZombieView. */
export class ZombieViewRegistry extends EntityViewRegistry<ZombieViewContext, ZombieView> {
    constructor() {
        super((presentation, typeId) => presentation.zombies[typeId] && (presentation.zombies[typeId].view ?? 'zombie'), context => context.zombie.typeId)
        // Every zombie is drawn by its animation: one view shows any (`zombie`), and the zombies that do something of
        // their own add to it.
        const views: Record<string, typeof ZombieView> = {
            zombie: ZombieView, flag: FlagZombieView, polevaulter: PoleVaulterView, newspaper: NewspaperView, dancer: DancerView,
            snorkel: SnorkelView,
            zomboni: ZomboniView, bobsled: BobsledView, dolphin: DolphinRiderView,
        }
        for (const [kind, View] of Object.entries(views)) this.registerView(kind, View)
    }
}
