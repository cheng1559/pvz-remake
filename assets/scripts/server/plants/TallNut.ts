import { damageIndex } from '@/shared/content/gameplay'
import { WallNut } from './WallNut'

/** A tall-nut: a wall-nut that stops a zombie vaulting over it; cracked all over, it blinks no more (Plant::DoBlink). */
export class TallNut extends WallNut {
    blocksVault(): boolean {
        return true
    }

    blinkMisses(): boolean {
        return damageIndex(this.health, this.maxHealth) === 2 || super.blinkMisses()
    }
}
