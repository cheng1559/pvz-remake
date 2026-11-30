import { showClip } from '@/client/reanim/clips'
import { POOL_CLEANER_SUCK_TICKS } from '@/shared/content/gameplay'
import { TICKS_PER_SECOND } from '@/shared/content/animation'
import type { ProjectileSnapshot } from '@/shared/protocol/index'
import { MowingProjectileView } from './MowingProjectileView'

/** LawnMower::Draw: how far down from its corner the water's line is, which hides what is below it as it goes in or out. */
const WATER_LINE = 75
/** LawnMower::Draw's SetClipRect from where its animation is (its translation and the animation's 18 down): x, top and width. */
const CLIP = { x: -50, top: -68, width: 150 } as const

/**
 * A pool cleaner running (PoolCleaner): on land its wheels (`fly`), in water afloat (`water`), and each way sucking
 * something up (`suck`, `landSuck`) for as long as it does. Going into water or out of it, it is as far down as it has
 * sunk and cut off at the water's line. No shadow while it is in water. Its own (PoolCleaner.snapshotOwn): how it is in
 * water (`waterHeight`), how far down (`sunk`), and the ticks left of its suck (`suckTicks`).
 *
 * The original's holds the last picture of its suck on land, its wheels standing; here they go on.
 */
export class PoolCleanerView extends MowingProjectileView {
    private shown: 'fly' | 'water' | 'suck' | 'landSuck' = 'fly'
    /** The ticks its suck had left as it was last shown: more now is another one. */
    private suckTicks = 0

    sync(projectile: ProjectileSnapshot): void {
        super.sync(projectile)
        const { waterHeight, sunk, suckTicks } = (projectile.own ?? {}) as { waterHeight?: string, sunk?: number, suckTicks?: number }
        if (this.shadowNode?.isValid) this.shadowNode.active = waterHeight === undefined
        const { animation } = this, clips = this.presentation.clips!
        if (!animation?.node.isValid) return
        const swims = waterHeight === 'swimming', left = suckTicks ?? 0
        const wanted = swims ? left && clips.suck ? 'suck' : 'water' : left && clips.landSuck ? 'landSuck' : 'fly'
        const again = left > this.suckTicks
        this.suckTicks = left
        const clip = clips[wanted] ?? clips.fly
        if (wanted !== this.shown || again) {
            // Its suck over, it goes back as it went into it; into water and out of it, at once (LawnMower::UpdatePool).
            const blend = this.shown === (swims ? 'suck' : 'landSuck') ? clips[this.shown]?.blend : undefined
            this.shown = wanted
            showClip(animation, clip, left ? { timeSeconds: (POOL_CLEANER_SUCK_TICKS - left) / TICKS_PER_SECOND } : blend ? { blend } : {})
        }
        const down = sunk ?? 0, scale = clip.scale ?? 1, y = clip.y ?? 0
        animation.node.setPosition(clip.x ?? 0, y - down)
        animation.setClip(waterHeight === undefined || swims ? null : {
            x: CLIP.x / scale, y: CLIP.top / scale, width: CLIP.width / scale, height: (WATER_LINE + y - down - CLIP.top) / scale,
        })
    }
}
