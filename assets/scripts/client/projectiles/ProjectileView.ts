import { clipNamed, prepareClips, showClip } from '@/client/reanim/clips'
import { modResources } from '@/client/content/ModResources'
import { type Node, Sprite, type SpriteFrame } from 'cc'
import type { AttachedShadow } from '@/client/level/BoardShadows'
import { boardToLayer, type Content, type EntityView, type LevelStage, plantShadow, type StageEvent } from '@/client/level/LevelStage'
import { getAtlasFrame } from '@/client/render/atlasFrame'
import { ParticlePlayer } from '@/client/particle/ParticlePlayer'
import { ReanimPlayer } from '@/client/reanim/ReanimPlayer'
import { SoundSystem } from '@/client/sound/SoundSystem'
import { uiNode } from '@/client/view/uiNode'
import type { ProjectilePresentationDefinition } from '@/shared/content/presentation'
import { renderOrder } from '@/shared/content/renderOrder'
import { mirrorX, ZOMBIE_WIDTH } from '@/shared/content/teams'
import type { ProjectileSnapshot } from '@/shared/protocol/index'

/** Projectile::DrawShadow: a thrown projectile's shadow is half its size by this far up, and no smaller above. */
const SHADOW_SHRINK_HEIGHT = 200
/**
 * Projectile::DoImpact: where the splat of a projectile is from its middle, forward and down, by default. Flying into
 * what it hits (`shotOffset`), ahead at its front, as the pea's; coming down (`lobOffset`), where it is. A shot already
 * past the middle of the zombie, this far from its corner, splats as far back.
 */
const SHOT_SPLAT: readonly [number, number] = [35, -2]
const LOB_SPLAT: readonly [number, number] = [0, 0]
const IMPACT_PAST = 60
const ZOMBIE_MIDDLE = 40

/**
 * A projectile as a view shows it: on the board the server's whole snapshot of it (or a waiting mower's, MowerSnapshot,
 * drawn as the projectile it sets off as); off it its type.
 */
export type ShownProjectile = Partial<ProjectileSnapshot> & Pick<ProjectileSnapshot, 'typeId'>

export interface ProjectileViewContext {
    node: Node
    content: Content
    projectile: ShownProjectile
    /** The board it is on; none off the board (offBoard.ts), where it is its picture alone. */
    stage?: LevelStage
}

/**
 * A projectile: its picture or its looping animation, turned the way it flies, with what goes with it apart from it
 * so that neither turns as it does: its shadow on the ground and the trail it leaves.
 */
export class ProjectileView implements EntityView<ProjectileSnapshot> {
    /** Its shadow, a node of the board's layer: on the ground under it, drawn with the ground. */
    shadowNode?: Node
    /** The board's hold on its shadow (BoardShadows.attach). */
    private boardShadow?: AttachedShadow
    /** Its animation, for one its presentation animates (a mower's), once loaded. */
    protected animation?: ReanimPlayer
    private trail?: ParticlePlayer
    /** It asked for its trail when the particle pools were full, and has none. */
    private trailRefused = false

    constructor(protected readonly context: ProjectileViewContext) {}

    protected get presentation(): ProjectilePresentationDefinition {
        const { content, projectile: { typeId } } = this.context, presentation = content.presentation.projectiles[typeId]
        if (!presentation) throw new Error(`Projectile presentation is not installed: ${typeId}`)
        return presentation
    }

    /** Each projectile's picture and its own shadow, by type: kept for the session once a level has loaded them. */
    private static readonly pictures = new Map<string, SpriteFrame>()
    private static readonly shadows = new Map<string, SpriteFrame>()

    /** Every projectile's picture, shadow and animation, so the first of each type draws at once. */
    static async preload(content: Content): Promise<void> {
        await Promise.all(Object.entries(content.presentation.projectiles).map(async ([id, definition]) => {
            if (definition.sprite) ProjectileView.pictures.set(id, await modResources.sprite(definition.sprite))
            if (definition.shadow) {
                const { sprite, cell, columns } = definition.shadow, atlas = await modResources.sprite(sprite)
                ProjectileView.shadows.set(id, getAtlasFrame(atlas, cell, atlas.originalSize.width / columns, atlas.originalSize.height, columns))
            }
            // A mower's animation is ready when the first one sets off.
            if (definition.clips) await prepareClips(Object.values(definition.clips))
            if (definition.burst) await prepareClips([clipNamed(content.presentation.clips, definition.burst.clip)])
        }))
    }

    async initialize(): Promise<void> {
        const { stage, projectile: { typeId }, content } = this.context, presentation = this.presentation
        // Off the board it is its picture alone: its shadow lies on the board's ground.
        if (!await this.picture() || !stage) return
        // Its shadow is apart from it, on the ground: its own picture, or the board's plant shadow about a point.
        const frame = presentation.shadow ? ProjectileView.shadows.get(typeId) : presentation.plantShadow ? await plantShadow(content, stage) : undefined
        if (presentation.shadow && !frame) throw new Error(`Projectile shadow is not installed: ${typeId}`)
        if (frame) {
            const { node, sprite } = uiNode({ name: 'ProjectileShadow', parent: stage.layer,
                ...(presentation.shadow ? { anchor: { x: 0, y: 1 } } : {}), sprite: { frame, sizeMode: Sprite.SizeMode.RAW, trim: false } })
            this.shadowNode = node
            this.boardShadow = stage.shadows.attach(sprite!)
        }
    }

    /**
     * Its picture, or its animation playing in a loop with its corner where the presentation has it; false if the
     * projectile went meanwhile.
     */
    private async picture(): Promise<boolean> {
        const { node, projectile: { typeId } } = this.context, { clips, sprite } = this.presentation
        if (clips) {
            const animation = uiNode({ name: 'ProjectileAnimation', parent: node, anchor: { x: 0, y: 1 } }).node
            const player = animation.addComponent(ReanimPlayer)
            await prepareClips([clips.fly])
            if (!node.isValid) return false
            showClip(player, clips.fly)
            this.animation = player
            return true
        }
        // Off the board no level has loaded it (preload).
        const frame = ProjectileView.pictures.get(typeId) ?? (sprite ? await modResources.sprite(sprite) : undefined)
        if (!frame) throw new Error(`Projectile sprite is not installed: ${typeId}`)
        if (!node.isValid) return false
        uiNode({ node, anchor: { x: 0, y: 1 }, sprite: { frame, sizeMode: Sprite.SizeMode.RAW, trim: false } })
        return true
    }

    /**
     * The projectile where it flies. One of the zombies' side flies left, mirrored across its hitbox. It points the way
     * it flies (ProjectileSnapshot.facing) and grows as it sets off (ProjectilePresentationDefinition.grow), both about
     * its middle.
     */
    sync(projectile: ProjectileSnapshot): void {
        const { node } = this.context, stage = this.stage, hitbox = stage.content.definitions.projectiles[projectile.typeId]?.hitbox
        const mirror = projectile.team === 'zombies' && hitbox ? 2 * hitbox.x + hitbox.width : 0
        const scale = ProjectileView.grown(this.presentation, projectile.age)
        let { x, y } = boardToLayer(projectile.x + mirror, projectile.y), angle = 0
        if ((projectile.facing !== undefined || scale !== 1) && hitbox) {
            // Mirrored, it already points left. The angle is counter-clockwise here, and the middle is from the node's
            // corner, y up.
            angle = projectile.facing === undefined ? 0 : (mirror ? Math.PI : 0) - projectile.facing
            const middle = ProjectileView.middle(stage, projectile.typeId)!
            const middleX = (mirror ? -1 : 1) * middle.x, middleY = -middle.y
            const cos = Math.cos(angle), sin = Math.sin(angle)
            x += middleX - scale * (cos * middleX - sin * middleY)
            y += middleY - scale * (sin * middleX + cos * middleY)
        }
        if (node.isValid) {
            node.setPosition(x, y)
            node.angle = angle * 180 / Math.PI
            node.setScale((mirror ? -1 : 1) * scale, scale, 1)
        }
        if (!hitbox) return
        // Each of the rest at its offset from the projectile, mirrored across the hitbox of one flying left.
        const { shadow, plantShadow, trail } = this.presentation
        const mirrored = projectile.team === 'zombies', top = boardToLayer(0, projectile.y).y
        const left = (offset: number) => boardToLayer(projectile.x + (mirrored ? 2 * hitbox.x + hitbox.width - offset : offset), 0).x
        const offset = shadow?.offset ?? plantShadow
        // The shadow lies as far down as the projectile flies above the ground, and is smaller the higher it was thrown.
        if (this.shadowNode?.isValid && offset) {
            const scale = (shadow?.scale ?? 1) * SHADOW_SHRINK_HEIGHT / (Math.min(projectile.lift ?? 0, SHADOW_SHRINK_HEIGHT) + SHADOW_SHRINK_HEIGHT)
            this.shadowNode.setPosition(left(offset.x), top - offset.y - (projectile.height ?? 0))
            this.shadowNode.setScale(mirrored ? -scale : scale, scale, 1)
        }
        // The trail leaves from the projectile itself, at its draw order; no save keeps it, so it starts here, again
        // after a load.
        if (trail && node.isValid) {
            const order = stage.projectileOrder(projectile.typeId, projectile.row)
            if (this.trail?.isValid) stage.reorderParticle(this.trail, order)
            else if (!this.trailRefused) {
                this.trail = stage.spawnParticle(order, { ...trail, unsaved: true }) ?? undefined
                // The particle pools were full, as Projectile::ProjectileInitialize's may be: it goes without one.
                this.trailRefused = !this.trail
            }
            if (this.trail?.isValid) {
                this.trail.node.setPosition(left(trail.x), top + trail.y)
                this.trail.node.setScale(mirrored ? -1 : 1, 1, 1)
            }
        }
    }

    /** The board it is on, which syncs it. */
    protected get stage(): LevelStage {
        const { stage, projectile } = this.context
        if (!stage) throw new Error(`Projectile is off the board: ${projectile.typeId}`)
        return stage
    }

    destroy(): void {
        this.boardShadow?.remove()
        if (this.shadowNode?.isValid) this.shadowNode.destroy()
        // Projectile::Die: its trail stays where it ended, launching no more, until its last particle is gone.
        if (this.trail?.isValid) this.trail.stop()
    }

    /**
     * Projectile::Draw's PvzpAnimateCurveFloat(0, ticks, mProjectileAge, from, 1, CURVE_LINEAR): the size of a projectile
     * that grows as it sets off, by its age; whole without one (a waiting mower).
     */
    static grown(presentation: Pick<ProjectilePresentationDefinition, 'grow'>, age: number | undefined): number {
        const grow = presentation.grow
        return grow && age !== undefined ? grow.from + (1 - grow.from) * Math.min(1, age / grow.ticks) : 1
    }

    /** The middle of a projectile from its corner: of its picture, or of its hitbox for an animated one. It turns about it. */
    static middle(stage: LevelStage, typeId: string): { x: number, y: number } | undefined {
        const picture = ProjectileView.pictures.get(typeId)?.originalSize, hitbox = stage.content.definitions.projectiles[typeId]?.hitbox
        return picture ? { x: picture.width / 2, y: picture.height / 2 } : hitbox && { x: hitbox.x + hitbox.width / 2, y: hitbox.y + hitbox.height / 2 }
    }

    /** Plant::Fire: the sound of what is fired. */
    static readonly fired: StageEvent = (stage, event) => {
        void SoundSystem.playSounds(stage.content.presentation.projectiles[String(event.data.typeId)]?.fireSounds)
    }

    /** Projectile::ConvertToFireball, ConvertToPea: the sound of what it was turned into. */
    static readonly lit: StageEvent = (stage, event) => {
        void SoundSystem.playSounds(stage.content.presentation.projectiles[String(event.data.typeId)]?.litSounds)
    }

    /**
     * Projectile::DoImpact: its sounds and its splat, and the projectile is gone. It needs no view: one that hit before
     * it was ever drawn splats as well. A piercing projectile flies on through what it hits (`through`): it stays, with
     * the sound of its hit, and only splats where it comes down.
     */
    static readonly impact: StageEvent = (stage, event, world) => {
        const through = event.data.through === true
        const typeId = String(event.data.typeId), projectile = stage.content.presentation.projectiles[typeId]
        // Projectile::PlayImpactSound: the armor worn before the hit sounds too, the shield in front of the helm, and
        // some armor muffles the projectile's own sound unless that is loud.
        const targetType = event.data.targetTypeId
        const target = typeof targetType === 'string' ? stage.content.presentation.zombies[targetType] : undefined
        const armor = event.data.shield ? target?.shield : event.data.helm ? target?.helm : undefined
        void SoundSystem.playSounds(armor?.impactSounds)
        if (!armor?.muffles || projectile?.loud) void SoundSystem.playSounds(projectile?.impactSounds)
        const impact = projectile?.impact, { x, y, targetId, row } = event.data
        if (!impact || through || typeof x !== 'number' || typeof y !== 'number') return
        const zombie = world.zombies.find(candidate => candidate.entityId === targetId)
        // A splat on a zombie follows it; one on a plant, on the ground, or the board's own (`free`) stays on the board.
        const attached = !impact.free && typeof targetId === 'number' && event.data.target !== 'plant'
        const parent = attached ? stage.node(targetId) : undefined
        const hitbox = stage.content.definitions.projectiles[typeId]?.hitbox, middle = ProjectileView.middle(stage, typeId)
        if (attached && !parent || !hitbox || !middle) return
        // One that flew into what it hit splats by its shot offset; one that came down on it from above (`above`), or
        // only on the ground, by its lob offset.
        const shot = typeof targetId === 'number' && event.data.above !== true
        const [forward, down] = shot ? impact.shotOffset ?? SHOT_SPLAT : impact.lobOffset ?? LOB_SPLAT
        // A projectile flying left splats at its mirrored front, across its hitbox.
        const mirrored = event.data.team === 'zombies', mirror = 2 * hitbox.x + hitbox.width
        const past = shot && zombie && (mirrored ? x + mirror < zombie.x + ZOMBIE_WIDTH - ZOMBIE_MIDDLE : x > zombie.x + ZOMBIE_MIDDLE)
        const offsetX = mirrorX(middle.x + forward - (past ? IMPACT_PAST : 0), mirror, mirrored), offsetY = middle.y + down
        const [top, bottom] = impact.yRange ?? [-Infinity, Infinity]
        // Not in the original, whose zombies with a shield never go into water: on a shield in water it goes down as far as
        // the body is drawn there (ZombieView's syncSink), to be on the shield still. A hit on the body or the helm splats
        // as the original's does on its swimmers.
        const sunk = event.data.shield ? zombie?.sunk ?? 0 : 0
        // Projectile::DoImpact: lower on one its view has deep in the water (a snorkel zombie swimming under it).
        const drop = attached && zombie ? stage.view(targetId as number)?.splatDrop?.(zombie) ?? 0 : 0
        const position = attached && zombie
            ? { x: x + offsetX - zombie.x, y: -(Math.max(top, Math.min(bottom, y + offsetY - zombie.y)) + sunk + drop) }
            : boardToLayer(x + offsetX, y + offsetY)
        const splat = { id: impact.id, ...position, seed: event.eventId >>> 0, recycle: true }
        if (parent) { ParticlePlayer.spawn({ parent, ...splat }); return }
        // The board's own is drawn over what flies in its row (the original's mRenderOrder + 1), so over the row's
        // zombies; any other on the board over everything.
        stage.spawnParticle(impact.free && typeof row === 'number' ? stage.projectileOrder(typeId, row) + 1 : renderOrder('top'), splat)
    }
}
