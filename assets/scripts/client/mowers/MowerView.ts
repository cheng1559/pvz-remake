import type { StageEvent } from '@/client/level/LevelStage'
import { SoundEffect, SoundSystem } from '@/client/sound/SoundSystem'
import { animateCurve } from '@/shared/content/animation'
import { MOWER_INTRO_X } from '@/shared/content/gameplay'
import type { PresentationSound } from '@/shared/content/presentation'
import type { MowerSnapshot } from '@/shared/protocol/index'
import { mowerSplash } from '../level/waterSplash'
import { ProjectileView } from '../projectiles/ProjectileView'

/**
 * How far right of its corner a waiting mower's animation is, as far down as it runs. LawnMower::Draw has the cached frame
 * 14 left of it and ReanimatorCache::MakeCachedMowerFrame the animation 10 into that frame: 10 left of where a lawn mower
 * runs once set off, and where a pool cleaner does.
 */
const WAITING_X = -4
/** The channel of a running mower's start sounds. */
const engine = (entityId: unknown) => `mower ${String(entityId)}`

/**
 * A row's lawn mower waiting at its house end (Mower), as LawnMower::Draw draws it: as the mowing projectile it sets
 * off as (ProjectileView, by that type's presentation), its animation held on its first frame where the original has
 * its cached frame, on the board's plant shadow. The intro brings it on (CutScene::UpdateIntro,
 * LevelIntro.mowerArrival). Set off (LawnMower::StartMower), it is gone, running on as a projectile (MowingProjectileView).
 */
export class MowerView extends ProjectileView {
    /** Its animation is held where it waits, once loaded. */
    private held = false

    sync(mower: MowerSnapshot): void {
        // CutScene::UpdateIntro: CalcPosition from MOWER_INTRO_X to where it waits, shown once on its way.
        const arrival = this.stage.intro.mowerArrival(mower.row)
        super.sync(arrival < 1 ? { ...mower, x: animateCurve(0, 1, arrival, MOWER_INTRO_X, mower.x, 'ease-in-out') } : mower)
        this.context.node.active = arrival > 0
        if (this.shadowNode?.isValid) this.shadowNode.active = arrival > 0
        const animation = this.animation
        if (this.held || !animation?.node.isValid) return
        this.held = true
        animation.node.setPosition(WAITING_X, animation.node.position.y)
        // Its first frame, however long it has played since it loaded.
        animation.seek(0)
        animation.pause()
    }

    /** LawnMower::StartMower. */
    static readonly activated: StageEvent = (stage, event) => {
        const sounds: readonly PresentationSound[] = stage.content.presentation.projectiles[String(event.data.typeId)]?.startSounds
            ?? [{ audio: SoundEffect.Lawnmower, foley: true }]
        sounds.forEach((sound, index) => { void SoundSystem.play(sound.audio, { ...sound, ...(index ? {} : { channel: engine(event.data.entityId) }) }) })
    }

    /** LawnMower::Update for a mower that sinks: a splash, its sound (PlaySample) and no more of its engine's (StopFoley). */
    static readonly sunk: StageEvent = (stage, event) => {
        const { entityId, typeId, x, y, row, team } = event.data
        if (typeof x !== 'number' || typeof y !== 'number' || typeof row !== 'number' || typeof entityId !== 'number') return
        SoundSystem.stopChannel(engine(entityId))
        void SoundSystem.play(SoundEffect.ZombieEnteringWater)
        mowerSplash(stage, x, y, 67, team === 'zombies', stage.projectileOrder(String(typeId), row) + 1, entityId)
    }

    /** LawnMower::UpdatePool: a pool cleaner going into water or out of it. */
    static readonly splashed: StageEvent = (stage, event) => {
        const { entityId, typeId, x, y, row, team, into } = event.data
        if (typeof x !== 'number' || typeof y !== 'number' || typeof row !== 'number' || typeof entityId !== 'number') return
        void SoundSystem.play(into === true ? SoundEffect.ZombieSplash : SoundEffect.PlantWater, { foley: true })
        mowerSplash(stage, x, y, 42, team === 'zombies', stage.projectileOrder(String(typeId), row) + 1, entityId)
    }

    /** LawnMower::MowZombie for a pool cleaner: what it sucks up is heard; its suck is its view's (PoolCleanerView). */
    static readonly sucked: StageEvent = (stage, event) => {
        void SoundSystem.playSounds(stage.content.presentation.projectiles[String(event.data.typeId)]?.suckSounds)
    }
}
