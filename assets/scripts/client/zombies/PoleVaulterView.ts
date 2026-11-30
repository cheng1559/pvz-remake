import { overWater, type Rect, ZOMBIE_BODY_LAYER, ZOMBIE_CLIPS } from '@/shared/content/gameplay'
import { mirrorX, PLANT_WIDTH, teamDirection, zombieTeam } from '@/shared/content/teams'
import { vaultAttack } from '@/shared/content/hitRects'
import type { ZombieSnapshot } from '@/shared/protocol/index'
import { boolean } from '@/shared/validate'
import type { StageEvent } from '@/client/level/LevelStage'
import { SoundEffect, SoundSystem } from '@/client/sound/SoundSystem'
import { type ShownZombie, ZombieView } from './ZombieView'

/**
 * The pole vaulter (ZombieDefinition.vault): it lands from its jump on its walk at once; its events are the sounds of
 * the vault and of its landing. Its own (PoleVaulter.snapshotOwn): `hasPole`.
 */
export class PoleVaulterView extends ZombieView {
    /**
     * Landing uses StartWalkAnim(0), without blending the held pole into the walk. Coming to the house holding its pole,
     * it changes to its walk at once as any winner does (WalkIntoHouse's StartWalkAnim(0)).
     */
    protected bodyBlend(zombie: ShownZombie): number {
        const landing = this.bodyClip === ZOMBIE_CLIPS.jump && (zombie.state === 'walking' || zombie.state === 'eating')
        return landing ? 0 : super.bodyBlend(zombie)
    }

    /** Its vault's attack rect as it is now (vaultAttack: PoleVaulter.attackRect). */
    protected attackRect(zombie: ZombieSnapshot): Rect {
        return vaultAttack(this.context.content.definitions.zombies[zombie.typeId].vault!, zombie.state, this.own(zombie, 'hasPole', boolean) ?? true)
    }

    /** Mowed as it lands from its vault, with no walking snapshot between: its walk stands in for the driver to take. */
    protected mowedOnWalk(zombie: ZombieSnapshot): boolean {
        return this.own(zombie, 'hasPole', boolean) === false && this.bodyClip === ZOMBIE_CLIPS.jump
    }

    /**
     * Jumping in water (`vault.water`), it is in it until it leaves it, and again once its feet come down into it, if it
     * lands in water: its foam goes along with its leg (ZombiePresentationDefinition.water's `vaultTrack`), from where it
     * was as it ran and, by the time it lands, to where it is as it walks on.
     */
    protected foamShift(zombie: ZombieSnapshot): number | undefined {
        if (zombie.state !== 'airborne') return super.foamShift(zombie)
        const { content, stage } = this.context, player = this.body, track = this.presentation.water?.vaultTrack
        const { vault, animation } = content.definitions.zombies[zombie.typeId], { water, landingOffset } = vault!
        if (!water || !track || !stage || player.loadedId !== this.clip(ZOMBIE_CLIPS.jump).reanimId) return undefined
        const part = zombie.animations[ZOMBIE_BODY_LAYER].time / animation.clips[ZOMBIE_CLIPS.jump].frames, landing = part >= water.lands
        if (part >= water.leaves && !landing) return undefined
        const x = Math.trunc(zombie.x) + teamDirection(zombieTeam(zombie)) * landingOffset
        if (landing && !overWater(content.definitions.boards[stage.level.board], stage.terrain, zombie.row, x)) return undefined
        const from = player.sampleTrack(track, 0), now = player.sampleTrack(track), end = player.sampleTrack(track, player.lastFrameTimeSeconds)
        if (!from || !now || !end) return undefined
        // Its leg comes a little short of where it walks on from: made up for as it lands.
        const short = landing ? -landingOffset / this.scale - (end.x - from.x) : 0
        return now.x - from.x + short * (part - water.lands) / (1 - water.lands || 1)
    }

    /** Zombie::UpdateZombiePolevaulter: a plant stops it in its jump: FOLEY_BONK, and PARTICLE_TALL_NUT_BLOCK over the plant. */
    static readonly blocked: StageEvent = (stage, event) => {
        const { typeId, x, y, row, team } = event.data
        if (typeof typeId !== 'string' || typeof x !== 'number' || typeof y !== 'number' || typeof row !== 'number') return
        void SoundSystem.play(SoundEffect.Bonk, { foley: true })
        const mirrored = team === 'plants'
        stage.particle('pvz:tallnutblock', x + mirrorX(60, PLANT_WIDTH, mirrored), y - 20, stage.zombieOrder(row, typeId) + 1, undefined, mirrored)
    }

    /** Zombie::UpdateZombiePolevaulter: the vault, and the step it takes; in water, that of leaving it (FOLEY_PLANT_WATER). */
    static readonly vaulted: StageEvent = (_stage, event) => {
        const { sound } = event.data
        const heard = sound === 'water' ? SoundEffect.PlantWater : sound === 'polevault' ? SoundEffect.PoleVault : SoundEffect.Grassstep
        void SoundSystem.play(heard, { foley: true })
    }
}
