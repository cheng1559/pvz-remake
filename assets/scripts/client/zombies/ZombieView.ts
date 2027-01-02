import { prepareReanims } from '@/client/reanim/ReanimAssets'
import { modResources } from '@/client/content/ModResources'
import { Color, Node, Sprite, SpriteFrame, Vec3 } from 'cc'
import type { BoardShadow } from '@/client/level/BoardShadows'
import { boardToLayer, type Content, type EntityView, type LevelStage, plantShadow, type StageEvent } from '@/client/level/LevelStage'
import { zombieDefinition } from './definitions'
import { renderOrder } from '@/shared/content/renderOrder'
import { mirrorX, ZOMBIE_WIDTH, zombieTeam } from '@/shared/content/teams'
import { swum, zombieRectAt, type ZombieSink, zombieSink } from '@/shared/content/hitRects'
import { ReanimPlayer } from '@/client/reanim/ReanimPlayer'
import { prepareClips, showClip } from '@/client/reanim/clips'
import { entityTint } from '@/client/view/tints'
import { uiNode } from '@/client/view/uiNode'
import { ParticlePlayer } from '@/client/particle/ParticlePlayer'
import type { ClientAnimationClip } from '@/client/content/ClientAnimationRegistry'
import { type GraveSnapshot, jsonRoundTrip, type JsonObject, type ZombieSnapshot, type WorldSnapshot } from '@/shared/protocol/index'
import { graveAt } from '@/shared/content/graves'
import { type LevelEntitySnapshot, parseSavedPlayback } from '@/client/level/LevelPresentationSnapshot'
import { exact } from '@/shared/validate'
import { attachmentTrack, type GraveZombiePresentation, type ZombiePresentationDefinition } from '@/shared/content/presentation'
import { type AnimationDefinition, damageIndex, isWaterCell, type Rect, ZOMBIE_BODY_LAYER, ZOMBIE_CLIPS, type ZombieDefinition } from '@/shared/content/gameplay'
import { ASSET_FPS, passedMark } from '@/shared/content/animation'
import { zombieClip } from '@/shared/content/zombieAnimation'
import { zombieSwims } from '@/shared/content/zombieStates'
import { EntityAttachments } from '@/client/view/EntityAttachments'
import { EntityHold } from '@/client/view/EntityHold'
import { type LayerClips, layerPlayback, LayerPlayers, type LayerShown, ownFrames, shownLayer } from '@/client/view/layerPlayback'
import type { ZombieFlash } from '@/client/level/EntityFlashes'
import { SoundEffect, SoundSystem } from '@/client/sound/SoundSystem'
import { MIRRORED_SHIFT, riseDirt, ZOMBIE_PIVOT, ZOMBIE_REANIM_OFFSET, zombiePartVisibility } from './zombieParts'
import { IceTrapView } from '@/client/view/IceTrapView'
import { foamPlayer, seekFoam } from '@/client/view/waterFoam'
import { ZombieSeaweed } from './ZombieSeaweed'
import { mowerPuff, playRemains } from '@/client/level/remains'
import { DIVE_SPLASH, POOL_SPLASH, waterSplash } from '@/client/level/waterSplash'

/** Sprites a zombie swaps in as it takes damage, by ID: dented helms and shields, the bare arm, the enraged head. */
export type ZombieViewSprites = Readonly<Record<string, SpriteFrame>>

/** How a view draws its zombie, where that is not the board's way. */
export interface ZombieDraw {
    /** Where the body goes in its node, in place of where each of its clips has it (a cached picture draws from the Reanim's origin). */
    position?: { x: number, y: number }
    /**
     * At its Reanim's own size, not the zombie's (ZombieDefinition.scale): a cached picture is a Reanimation of its own,
     * not the zombie (ReanimatorCache::MakeCachedZombieFrame leaves out mScaleZombie), in a packet and in hand.
     */
    ownSize?: true
    /** `false`: without its shadow. */
    shadow?: boolean
}

/**
 * A zombie as a view shows it: on the board the server's snapshot of it; off it (offBoard.ts) the same of a zombie that
 * is no entity, whole and at rest, playing what whoever shows it has it play. Off the board it stands (`standing`:
 * Zombie::LoadReanim not on the board), which no zombie on it does.
 */
export type ShownZombie = Omit<ZombieSnapshot, 'entityId' | 'slot' | 'state'> & { state: ZombieSnapshot['state'] | 'standing' }

export interface ZombieViewContext {
    node: Node
    content: Content
    zombie: ShownZombie
    /** The board it is on; none off the board, where it stands as `zombie` has it from the start. */
    stage?: LevelStage
    draw?: ZombieDraw
}


/** Zombie::Draw's clip of what holds it: how far round it that reaches. */
const HELD_REACH = 400

/** Off the board a zombie is whole: it swaps in none of the sprites of a damaged one. */
const NO_FLASH: ZombieFlash = { body: 0, shield: 0, recoil: 0 }

/**
 * Zombie::GetDrawPos' CLIP_HEIGHT_OFF: nothing of a body is cut off, a line far below it (a snorkel zombie before the water cuts
 * it in its jump, a dolphin rider where nothing cuts it).
 */
export const UNCUT = -1000

/**
 * A zombie, drawn by its animation (ZombieDefinition.animation): one player for its body, showing the clip its layer
 * is on at its time into it, as a plant's view shows its layers. The pictures are the presentation's clip of the same
 * name. On the board the server keeps the animation and `sync` follows its snapshots, with what else the board does to
 * a zombie; off the board whoever shows the zombie gives it what to play (ZombieViewContext.zombie), and it stands so,
 * turning with `turn`. Either way `pose` shows it. What only some zombies do is their own views' (DancerView,
 * PoleVaulterView, NewspaperView, chosen by the presentation's `view`), and a Mod's view extends it as a plant's
 * extends PlantView.
 */
export class ZombieView implements EntityView<ZombieSnapshot> {
    /**
     * Its shadow off the board, a node beside its own, under what else is there; a winner's too, as it walks on into
     * the house. None when it is drawn without (ZombieDraw.shadow), nor on the board, where its shadow is `shadow`.
     */
    shadowNode?: Node
    /** Its shadow on the board: on the ground under it, drawn with the ground and with its row's others (BoardShadows). */
    shadow?: BoardShadow
    /** Its shadow's picture. */
    private shadowFrame?: SpriteFrame
    /** Its attachment list: flags, marks and other effects that belong to it, which go on with it into the house. */
    readonly attachments = new EntityAttachments()
    /** Its animation (ZombieDefinition.animation): what its layers play, kept by the server on the board. */
    protected readonly animation: AnimationDefinition
    /** The layers' players are in it, with what goes on the body: a view moves the zombie's picture by it. */
    protected readonly root: Node
    /** Its layers: the body, one player for all its clips, which it changes between in place; over it what it carries. */
    private readonly layers: LayerPlayers
    /** The clip its body is on. */
    protected bodyClip: string | null = null
    /** What applyParts last showed, as a number of its own; none before the first and after a change of body. */
    private parts = -1
    private mowerDriver: ReanimPlayer | null = null
    /** The zombie as it was last shown. */
    protected latestZombie: ShownZombie | null = null
    /** Its hit flashes in the frame being drawn: its body's (Zombie::mJustGotShotCounter), its shield's and the shield's recoil. */
    protected flash = NO_FLASH
    /** Its body sits down, coming up out of a grave or in water, and hidden in part (syncSink). */
    private sinking = false
    /** Its body is drawn further off than its clip has it (bodyShift, syncSink). */
    private shifted = false
    /** In water, how much higher than any other's its image is drawn, which the water's line does not go by (syncSink). */
    private imageUp = 0
    /** The plain swimmer's foam round it in water, and under its shield's middle (syncFoam); each made the first time it shows. */
    private foam?: ReanimPlayer
    /** The tick its foam was last shown at, and the ticks it stood still (syncFoam). */
    private foamSeen?: number
    private foamStill = 0
    private shieldFoam?: ReanimPlayer
    /** The seaweed on it, once it is drawn with it (syncSeaweed). */
    private seaweed?: ZombieSeaweed
    /** What a plant holds it with, drawn on it, once one does (hold). */
    private held?: EntityHold
    /** How far the game over has gone at its last syncGameOverWalk, in ticks: its blend goes on by what has gone since. */
    private gameOverTicks = 0
    /** Where its walk into the house had it on the board at the last syncGameOverWalk, which the server no longer moves. */
    private walkPlace?: { x: number, y: number }
    /** The zombies have won: a winner takes its walk into the house at once (bodyBlend). */
    protected won = false
    /** Where its body's clip was at the last snapshot, for the marks of its steps it has come to since. */
    private stepped?: { clip: string, time: number }
    /** The ice it stands in while frozen (Zombie::DrawIceTrap), around its layers; on the board only. */
    private ice?: IceTrapView
    /** Its shadow's picture's size, which it is scaled about the middle of (placeShadow). */
    private shadowSize = { width: 0, height: 0 }

    private readonly node: Node
    protected readonly presentation: ZombiePresentationDefinition
    /** Its type, whose clips it draws. */
    readonly typeId: string
    /** Its gameplay definition: the helm and shield for their full health. */
    private readonly gameplay: Pick<ZombieDefinition, 'helm' | 'shield' | 'tube' | 'waterLine'>
    /** Zombie::mScaleZombie: the size its body is drawn at (ZombieDefinition.scale). */
    protected readonly scale: number
    private readonly draw: ZombieDraw

    constructor(protected readonly context: ZombieViewContext) {
        const { content, zombie } = context, definition = content.definitions.zombies[zombie.typeId]
        this.node = context.node
        this.typeId = zombie.typeId
        this.presentation = zombieDefinition(content.presentation, zombie.typeId)
        this.gameplay = definition
        this.scale = context.draw?.ownSize ? 1 : definition.scale ?? 1
        this.animation = definition.animation
        this.draw = context.draw ?? {}
        this.root = uiNode({ name: 'Layers', parent: this.node }).node
        this.layers = new LayerPlayers(this.root, Object.keys(this.animation.layers))
        for (const layer of Object.keys(this.animation.layers)) if (layer !== ZOMBIE_BODY_LAYER) this.attachments.add(this.layers.player(layer).node)
    }

    /** The sprites it swaps in as it takes damage; none off the board, where it is shown whole. */
    protected sprites: ZombieViewSprites = {}

    /** The body layer's player: what it carries is on its parts. */
    protected get body(): ReanimPlayer { return this.layers.player(ZOMBIE_BODY_LAYER) }

    /** The body's player, once it shows a clip. */
    private get player(): ReanimPlayer | null {
        const player = this.body
        return player.loadedId ? player : null
    }

    /** Every zombie's swapped sprites and dropped parts, ready before play: once, for its views of every kind. */
    static async preload(content: Content): Promise<void> {
        if (this !== ZombieView) return
        const ids = new Set(Object.values(content.presentation.zombies).flatMap(zombie => [...swapSprites(zombie),
            ...Object.values(zombie.drops).flatMap(drop => drop?.image ? [drop.image] : [])]))
        await Promise.all([...ids].map(id => modResources.sprite(id)))
    }

    async initialize(): Promise<void> {
        const { content, stage, zombie } = this.context
        // Zombie::DrawShadow under it, unless it is drawn without.
        const shadow = this.draw.shadow === false || !this.presentation.shadow ? undefined : await plantShadow(content, stage)
        if (stage) {
            this.sprites = Object.fromEntries(await Promise.all(swapSprites(this.presentation).map(async id => [id, await modResources.sprite(id)] as const)))
            const look = content.presentation.iceTrap
            this.ice = await IceTrapView.create(this.root, this.root.children[0], look, this.presentation.iceTrap ?? look.zombie)
        }
        if (shadow) this.shadowSize = { width: shadow.originalSize.width, height: shadow.originalSize.height }
        this.shadowFrame = shadow
        if (shadow && stage) {
            // On the board it is one of the board's shadows; a zombie of another size has its shadow so (placeShadow).
            this.shadow = stage.shadows.add(shadow)
            this.shadow.scale = this.presentation.shadow!.scale ?? 1
        } else if (shadow) {
            // Off the board its shadow goes beside its node.
            this.shadowNode = this.shadowBeside(shadow, this.node.parent!)
        }
        await prepareReanims(this.playable())
        if (!stage) this.stand(zombie)
    }

    /**
     * The zombie on the board for a frame, by the server's snapshot: where it stands, facing its side's way, rising from
     * a grave, its shadow, and what the board does to any zombie (its hit flash, a chilled one blue, a burned one black,
     * a mowed one on the mower's driver). `onBoard` shows the zombie itself.
     */
    sync(zombie: ZombieSnapshot, world: WorldSnapshot): void {
        this.won = world.result === 'lost'
        // A zombie that stands where it stood (eating, frozen) is left there: placing it anew has the engine work its
        // world position and its children's out again.
        const at = boardToLayer(zombie.x, zombie.y), position = this.node.position
        if (position.x !== at.x || position.y !== at.y) this.node.setPosition(at.x, at.y)
        this.latestZombie = zombie
        this.flash = this.context.stage?.flashes.zombie(zombie.entityId, world.gameplayTick) ?? NO_FLASH
        this.syncFacing(zombie)
        // Its ice turns with it, across its width as what falls off it does; none in water (Zombie::DrawIceTrap, mInPool).
        this.ice?.sync(!!zombie.frozen && zombie.sunk === undefined, this.mirrored ? ZOMBIE_WIDTH : undefined)
        // Zombie::PlayDeathAnim removes the surprise mark (AttachmentReanimTypeDie).
        if (zombie.state === 'dying' || zombie.state === 'mowered') {
            for (const armor of [this.presentation.helm, this.presentation.shield]) {
                if (armor?.clips) this.attachments.remove(armor.clips.drop.reanimId)
            }
        }
        if (zombie.alpha !== this.shownAlpha) uiNode({ node: this.node, opacity: this.shownAlpha = zombie.alpha })
        this.placeShadow()
        const shadowed = this.hasShadow(zombie)
        if (this.shadow) {
            this.shadow.row = zombie.row
            this.shadow.visible = shadowed
        } else if (this.shadowNode) this.shadowNode.active = shadowed
        this.applyHitFlash(zombie)
        this.applyColor(zombie)
        if (zombie.state === 'mowered') {
            this.syncMowered(zombie)
            this.syncFoam(zombie, world.gameplayTick)
            this.syncSeaweed(zombie)
            return
        }
        this.step(zombie)
        this.onBoard(zombie, world)
        this.syncFoam(zombie, world.gameplayTick)
        this.syncSeaweed(zombie)
        this.syncHeld(zombie)
    }

    /** The seaweed of one that came up out of water, on its body as it is drawn (ZombieSeaweed). */
    private syncSeaweed(zombie: ZombieSnapshot): void {
        const places = zombie.seaweed && this.presentation.seaweed, player = places ? this.player : null
        if (!places || !player) return
        this.seaweed ??= new ZombieSeaweed(places, player, this.attachments, zombie.entityId)
        this.seaweed.sync(player)
    }

    /**
     * What a plant holds it with (`clip`, its place from where the zombie stands, unless its presentation has another:
     * `grabbed`) is drawn on it from now on, `ticks` into it; a plant that holds it says so each frame.
     */
    hold(clip: ClientAnimationClip, ticks: number): void {
        this.held ??= new EntityHold(this.root, this.attachments, clip, ticks, () => { if (this.latestZombie) this.syncHeld(this.latestZombie) })
    }

    /**
     * What holds it goes down with its body (mBodyY), cut off at the water's line as its body is, turned round across its
     * width on one facing right.
     */
    private syncHeld(zombie: ShownZombie): void {
        if (!this.held?.ready) return
        const { player, clip } = this.held
        const at = this.grabbedAt(zombie) ?? { x: clip.x ?? 0, y: -(clip.y ?? 0) }
        const x = mirrorX(at.x, ZOMBIE_WIDTH, this.mirrored), y = -at.y - (zombie.sunk ?? 0)
        player.node.setPosition(x, y)
        player.node.setScale(this.mirrored ? -1 : 1, 1, 1)
        if (zombie.sunk === undefined) {
            player.setClip(null)
            return
        }
        player.setClip({ x: -HELD_REACH, y: -HELD_REACH, width: 2 * HELD_REACH, height: Math.max(0, HELD_REACH + this.waterLine(zombie.sunk) + y) })
    }

    /**
     * Where what a plant holds it with lies from where it stands, down positive, in place of where the clip has it: its
     * presentation's `grabbed`, unless its view has none now (a dolphin rider off its dolphin).
     */
    protected grabbedAt(_zombie: ShownZombie): { x: number, y: number } | undefined {
        return this.presentation.grabbed
    }

    /** The water's line, down from where one `sunk` so deep stands, as its body is cut off at it (syncSink). */
    protected waterLine(sunk: number): number {
        return sunk + this.context.content.presentation.graves.zombie.clip.bottom - swum(sunk, this.swims, false).hidden
    }

    /** All the way in the water, not going in or coming out (`poolHeight`) or up (`riseTicks`), nor dying or mowed: as it has foam. */
    protected afloat(zombie: ZombieSnapshot): boolean {
        return zombie.sunk !== undefined && zombie.poolHeight === undefined && !zombie.riseTicks && zombie.state !== 'dying' && zombie.state !== 'mowered'
    }

    /**
     * In water, the plain swimmer's foam (`pvz:zombie-foam`) over the body, whole and untinted, its frame by the level's
     * ticks as each zombie's own (standing still with them, and with the zombie frozen, as a swim's does). One without a
     * ducky tube has it round its body (ZombiePresentationDefinition.water), drawn as its body is: where, at its size,
     * turned or not; at the water's line.
     * A shield with foam of its own (`waterFoam`) has another under its middle, while it is worn and the body has foam:
     * that one, or its clip's on a tube (ZombieParts.pool's `water`, a swim's). As one with a tube has its swim, one
     * without has its foam only all the way in (afloat), and as its view has it in the air (foamShift).
     */
    private syncFoam(zombie: ZombieSnapshot, tick: number): void {
        // Out of the water its body is not asked for: one off the board may have none yet.
        const shift = this.afloat(zombie) ? this.foamShift(zombie) : undefined
        const body = shift === undefined ? null : this.player
        const { shield } = this.presentation, pool = this.poolParts(zombie)
        const own = !!body && !pool
        const foamed = own || !!body && !!pool && pool.water.some(track => body.trackIds.includes(track))
        const shielded = foamed && !!shield?.waterFoam && zombie.shieldHealth > 0 && body!.trackIds.includes(shield.track)
        if (zombie.frozen && this.foamSeen !== undefined) this.foamStill += tick - this.foamSeen
        this.foamSeen = tick
        const at = tick - this.foamStill
        this.foam = this.syncFoamPlayer(this.foam, own, zombie, at, shift)
        this.shieldFoam = this.syncFoamPlayer(this.shieldFoam, shielded, zombie, at + SHIELD_FOAM_PHASE_TICKS, shift, shield?.track)
    }

    /**
     * How much further right in its body's pixels its foam is than where it stands; none (undefined) where it has none: in
     * the air, its body flying on ahead of where it stands, unless its view has it there.
     */
    protected foamShift(zombie: ZombieSnapshot): number | undefined {
        return zombie.state === 'airborne' ? undefined : 0
    }

    /**
     * One foam of syncFoam's, if `shown`: at the body's water line, `shift` on (foamShift), or with its middle under the
     * middle of `under` (a track of the body's). One of another width (`water.foamWidth`) is so about its own middle.
     */
    private syncFoamPlayer(foam: ReanimPlayer | undefined, shown: boolean, zombie: ZombieSnapshot, tick: number, shift = 0, under?: string): ReanimPlayer | undefined {
        if (!shown) {
            if (foam) foam.node.active = false
            return foam
        }
        foam ??= this.foamPlayer()
        foam.node.active = true
        const body = this.player!, { position, scale } = body.node
        foam.node.setPosition(position.x + ((this.presentation.water?.foamX ?? 0) + shift) * scale.x, position.y - this.imageUp)
        const { water } = this.presentation
        const wide = water?.foamWidth ?? 1
        foam.node.setScale(scale.x * wide, scale.y, 1)
        foam.node.setSiblingIndex(this.root.children.length - 1)
        if (!seekFoam(foam, tick, zombie.entityId)) return foam
        const widened = wide !== 1 && foam.getTrackWorldPosition(foam.trackIds[0])
        if (widened) {
            // Its middle is `wide` times as far across from where it is drawn from: back to where it is at its own width.
            const at = this.root.inverseTransformPoint(new Vec3(), widened), from = foam.node.position
            foam.node.setPosition(from.x + (at.x - from.x) * (1 / wide - 1), from.y)
        }
        const track = under && body.getTrackWorldPosition(under), middle = under && foam.getTrackWorldPosition(foam.trackIds[0])
        if (track && middle) {
            const over = this.root.inverseTransformPoint(new Vec3(), track).x - this.root.inverseTransformPoint(new Vec3(), middle).x
            foam.node.setPosition(foam.node.position.x + over, foam.node.position.y)
        }
        return foam
    }

    private foamPlayer(): ReanimPlayer {
        return foamPlayer(this.root, this.context.content)
    }

    /**
     * Zombie::UpdateZombieWalking: as its body's walk comes to each of its `steps` marks between two snapshots, the
     * effect under its feet (ZombiePresentationDefinition.steps), mirrored with a zombie walking right.
     */
    private step(zombie: ZombieSnapshot): void {
        const steps = this.presentation.steps
        if (!steps) return
        const body = zombie.animations[ZOMBIE_BODY_LAYER], last = this.stepped
        this.stepped = body && { clip: body.clip, time: body.time }
        const clip = body && this.animation.clips[body.clip], stage = this.context.stage
        // Zombie::UpdateZombieWalking, which a zombie rising from a grave does not run yet; one in water kicks up nothing.
        if (!stage || !clip?.ground || zombie.state !== 'walking' || zombie.riseTicks || zombie.sunk !== undefined || last?.clip !== body.clip) return
        const mirrored = zombie.team === 'plants'
        for (const mark of steps.marks) {
            if (!passedMark(clip, last.time, body.time, mark.at)) continue
            stage.particle(steps.effect, zombie.x + mirrorX(mark.x, ZOMBIE_WIDTH, mirrored), zombie.y + mark.y,
                stage.zombieOrder(zombie.row, zombie.typeId) - 1, undefined, mirrored)
        }
    }

    /** The zombie itself on the board, by the server's snapshot: its layers and what it has on. A view adds what its zombie does here. */
    protected onBoard(zombie: ZombieSnapshot, _world: WorldSnapshot): void {
        this.pose(zombie)
    }

    /**
     * A field of what only its kind shows (ZombieSnapshot.own, its server class's snapshotOwn), read by `read` (a check of
     * shared/validate); none where its kind shows none, or off the board.
     */
    protected own<T>(zombie: ShownZombie, field: string, read: (value: unknown, name: string) => T): T | undefined {
        const value = zombie.own?.[field]
        return value === undefined ? undefined : read(value, `${zombie.typeId}.own.${field}`)
    }

    /**
     * A particle effect of the zombie's in board coordinates, at `order` (`renderOrder`), over everything on the board
     * (RENDER_LAYER_TOP) without one. `mirrored`: the effect turned round, for a zombie facing right.
     */
    protected particle(effect: string, x: number, y: number, order = renderOrder('top'), tint?: Color, mirrored?: boolean): void {
        this.context.stage?.particle(effect, x, y, order, tint, mirrored)
    }

    /**
     * Off the board (the almanac, a packet's picture, the street before a level), it turns to face right, as one on the
     * plants' side does (`mirrored`), or left again (Zombie::IsWalkingBackwards).
     */
    turn(mirrored: boolean): void {
        if (this.context.stage) throw new Error(`A zombie on the board faces its side's way: ${this.typeId}`)
        const zombie = { ...this.latestZombie ?? this.context.zombie }
        if (mirrored) zombie.team = 'plants'
        else delete zombie.team
        this.stand(zombie)
    }

    /**
     * Zombie::HasShadow, on the board and off it: it hides its shadow while falling, vaulting, coming up or in water, and as
     * its view's kind has it (a bobsled team on its sled). A mowed one keeps it where it stood as its body is drawn into the
     * mower. A burned one (headless, standing black) has none, as charred remains have none; the original's HasShadow keeps it.
     */
    protected hasShadow(zombie: ShownZombie): boolean {
        return zombie.state !== 'dying' && zombie.state !== 'burned' && zombie.state !== 'airborne' && !zombie.riseTicks && zombie.sunk === undefined
    }

    /** The zombie off the board: whole, on what its body is given to play. */
    private stand(zombie: ShownZombie): void {
        this.latestZombie = zombie
        this.syncFacing(zombie)
        this.placeShadow()
        if (this.shadowNode) this.shadowNode.active = this.hasShadow(zombie)
        // The board draws a shield in its own colors, apart from the body's (applyHitFlash); a picture's shield takes the
        // picture's color with the rest, as a packet's gray.
        this.pose(zombie, false)
    }

    /**
     * What a layer of the zombie shows of what it plays (shownLayer). A zombie drawn without the super long death falls
     * with its plain one, at that one's length. A Mod shows another clip in its place here, loaded by `playable`.
     */
    protected shown(layer: string, zombie: ShownZombie): LayerShown | undefined {
        const state = zombie.animations[layer]
        const shown = state && shownLayer(state, zombie.animations, this.layerClips)
        if (shown && layer === ZOMBIE_BODY_LAYER) {
            const name = this.bodyShows(zombie)
            if (name !== state.clip) {
                shown.key = name
                shown.clip = this.clip(name)
            }
        }
        return shown
    }

    /**
     * The presentation's clip its body shows for what it plays: all the way in water, its `swimEat` for its eat where it
     * has one (ZombiePresentationDefinition.clips) and swims (zombieSwims), as the swim is its walk there; going in or
     * coming out it has its legs.
     */
    private bodyShows(zombie: ShownZombie): string {
        const name = body(zombie).clip
        const swims = zombie.sunk !== undefined && zombie.poolHeight === undefined && zombieSwims(this.gameplay, zombie)
        return name === ZOMBIE_CLIPS.eat && swims && this.clips()[ZOMBIE_CLIPS.swimEat] ? ZOMBIE_CLIPS.swimEat : name
    }

    /** The zombie's clips, for what a layer shows (shownLayer): made once, as it is asked for every layer every frame. */
    /** The layers the board last posed it on (pose): a snapshot's, new each tick. */
    private posedAnimations: ShownZombie['animations'] | undefined
    /** The zombie being posed, and what its layers ask of it as they are shown (pose). */
    private posing!: ShownZombie
    private asked?: { shown: Parameters<LayerPlayers['show']>[0], options: Parameters<LayerPlayers['show']>[1] }

    private readonly layerClips: LayerClips = {
        picture: name => this.clip(name),
        played: name => zombieClip(this.animation, this.clips()[name] ? name : CLIP_FALLBACKS[name] ?? name),
        frames: reanimId => ReanimPlayer.frames(reanimId) ?? 0,
    }

    /** How a player shows what the zombie's body plays (the mower's driver takes the body's place). */
    private playback(zombie: ShownZombie, player: ReanimPlayer): ReturnType<typeof layerPlayback> {
        return layerPlayback(this.shown(ZOMBIE_BODY_LAYER, zombie)!, player)
    }

    private placeShadow(): void {
        const board = this.shadow, node = this.shadowNode
        if (!board && !node) return
        const { y, scale = 1 } = this.presentation.shadow!, { width, height } = this.shadowSize
        const shadowX = this.node.position.x + this.shadowX() + width * (1 - scale) / 2
        const shadowY = this.node.position.y + y - height * (1 - scale) / 2
        if (board) {
            board.x = shadowX
            board.y = shadowY
        } else if (node!.position.x !== shadowX || node!.position.y !== shadowY) node!.setPosition(shadowX, shadowY)
    }

    /** How far right of it its shadow starts; one of a zombie of another size is so about its middle. Zombie::DrawShadow's place differs for a zombie walking right. */
    private shadowX(): number {
        const shadow = this.presentation.shadow
        if (!shadow) return 0
        return this.mirrored ? shadow.backwardsX ?? shadow.x : shadow.x
    }

    /** A shadow that is a node of its own in `parent` (layShadow), hidden until it is placed: off the board, and a winner's. */
    private shadowBeside(frame: SpriteFrame, parent: Node): Node {
        const node = uiNode({
            name: 'ZombieShadow', parent, anchor: { x: 0, y: 1 }, active: false,
            sprite: { frame, sizeMode: Sprite.SizeMode.RAW, trim: false },
        }).node
        const scale = this.presentation.shadow!.scale
        if (scale !== undefined) node.setScale(scale, scale, 1)
        this.layShadow(node, parent)
        return node
    }

    /** Its shadow's node goes in `parent` under what else is there, its body too. */
    private layShadow(shadow: Node, parent: Node): void {
        if (shadow.parent !== parent) shadow.setParent(parent)
        shadow.setSiblingIndex(0)
    }

    get players(): ReanimPlayer[] { return this.layers.shown.filter(player => player.node.isValid) }

    /**
     * Zombie::DrawReanim for a body sitting down, coming up out of a grave or in water (zombieSink): it is drawn as far
     * down, cut off at its rect (its rise's, a grave's in water) as much higher as it is hidden. In water a
     * tube, the hand on it and the water round it are drawn whole (ZombieParts.pool), the tube cut off once it dies, and all
     * of them once it is dragged under (Zombie::ReanimReenableClipping).
     */
    private syncSink(zombie: ShownZombie): void {
        // Only a sink or a shift owns this offset; a pending landing keeps its jump-origin compensation.
        const player = this.player, sink = this.drawnSink(zombie), shift = this.bodyShift(zombie)
        if (!player || !sink && !this.sinking && !shift && !this.shifted) return
        const shows = this.bodyShows(zombie), at = this.clip(shows), drawn = this.drawnAt(shift, at)
        this.sinking = !!sink
        this.shifted = !!shift
        if (!sink) {
            player.setClip(null)
            this.place(player.node, drawn.x, drawn.y)
            return
        }
        // In water the line of one without a tube does not go up as it eats, nor a swimmer's eating as it swims (`swimEat`),
        // as their rects' do (sinkOf): GetDrawPos' 7 hides what the original's eat has under the water's line, its legs
        // and its dry tube. Nor does it come down 7 as one coming up out of water gets there (surfaced): its line is a
        // swimmer's all the way.
        const pool = this.poolParts(zombie), inWater = zombie.sunk !== undefined
        const steady = inWater && (!!zombie.riseTicks || !pool || shows === ZOMBIE_CLIPS.swimEat)
        const { sunk, hidden } = steady ? swum(sink.sunk, this.swims, false) : sink
        const { clip } = zombie.riseTicks ? this.rise(zombie) : this.context.content.presentation.graves.zombie
        this.place(player.node, drawn.x, drawn.y - sunk)
        // DrawReanim's rect is the body's, from its image's own offset (ZOMBIE_REANIM_OFFSET): as high in its Reanim for
        // the football zombie, drawn 16 higher, as for any other. In water, not as the original's has it, whose others
        // never go into it, the water's line is one over the board for them all, so that none is cut short as it goes in.
        const up = at.y - ZOMBIE_REANIM_OFFSET.y
        this.imageUp = inWater ? up : 0
        const top = sunk + clip.y, bottom = sunk + clip.bottom - hidden
        const x = player.node.position.x - (at.x - ZOMBIE_REANIM_OFFSET.x), y = player.node.position.y - (inWater ? 0 : up)
        // DrawReanim clips in board pixels. The mask is local to the scaled, possibly mirrored body.
        player.setClip({
            x: (this.turned ? x - clip.x - clip.width : clip.x - x) / this.scale,
            y: (top + y) / this.scale,
            width: clip.width / this.scale,
            height: Math.max(0, bottom - top) / this.scale,
            ...pool && !zombie.riseTicks && zombie.poolHeight !== 'under' ? { ignore: [...pool.unclipped.filter(track => zombie.state !== 'dying' || !pool.tube.includes(track)), ...pool.water] } : {},
        })
    }

    /**
     * Zombie::GetDrawPos' mImageOffsetX and mImageOffsetY of its kind's own: how much further right and lower than its clip has
     * it its body is drawn now, turned round with it (a dolphin rider's riding and swimming), its rect for the water's line with
     * it; none but a view's. Its rects stay where they are, and what a plant holds it with.
     */
    protected bodyShift(_zombie: ShownZombie): { x: number, y: number } | undefined {
        return undefined
    }

    /** Where its body is placed for a clip placed at `at`: `shift` (bodyShift) further, the other way turned round. */
    private drawnAt(shift: { x: number, y: number } | undefined, at: { readonly x?: number, readonly y?: number }): { x: number, y: number } {
        const x = at.x ?? 0, y = at.y ?? 0
        return shift ? { x: x + (this.turned ? -shift.x : shift.x), y: y - shift.y } : { x, y }
    }

    /** What its line in water goes by (swum): its type's, at the size it is drawn. */
    protected get swims(): Pick<ZombieDefinition, 'scale' | 'waterLine'> {
        return { scale: this.scale, waterLine: this.gameplay.waterLine }
    }

    /** Zombie::GetDrawPos' mBodyY as it is drawn: how far below where it stands its body sits (drawnSink), none on the ground. */
    bodySunk(zombie: ShownZombie): number {
        return this.drawnSink(zombie)?.sunk ?? 0
    }

    /** How much of it sits down and is hidden as it is drawn: as its rects have it (sinkOf), unless its view draws more of it. */
    protected drawnSink(zombie: ShownZombie): ZombieSink | undefined {
        return this.sinkOf(zombie)
    }

    /** How much of it sits down and is hidden (zombieSink): rising or in water, on the board it is on; none off it. */
    protected sinkOf(zombie: ShownZombie): ZombieSink | undefined {
        const { content, stage } = this.context
        if (!stage || !zombie.riseTicks && zombie.sunk === undefined) return undefined
        return zombieSink(zombie as ZombieSnapshot, content.definitions.zombies[zombie.typeId], content.definitions.boards[stage.level.board], this.calledUp(zombie))
    }

    /** Its ducky tube, as its presentation has it, while it wears one: none without. A view whose zombie has water of its own says so. */
    protected poolParts(zombie: ShownZombie): ZombiePresentationDefinition['parts']['pool'] {
        return zombie.tube ? this.presentation.parts.pool : undefined
    }

    /** How it is drawn coming up while it rises (`riseTicks`): out of a grave, unless its view has it come up otherwise. */
    protected rise(_zombie: ShownZombie): GraveZombiePresentation {
        return this.context.content.presentation.graves.zombie
    }

    /** While it rises, whether it was called up into a troupe rather than out of a grave (Zombie.calledUp). */
    protected calledUp(_zombie: ShownZombie): boolean {
        return false
    }

    /**
     * Its body and attack rects, the ones the server goes by (zombieRectAt: Zombie::GetZombieRect, GetZombieAttackRect),
     * on the board where `zombie` has it stand as the frame draws it, not in the server's whole pixels, or where its walk
     * into the house has it: what `/hitboxes` outlines.
     */
    hitRects(zombie: ZombieSnapshot): { body: Rect, attack: Rect } {
        const team = zombieTeam(zombie), sink = this.sinkOf(zombie)
        const { x, y } = this.walkPlace ?? zombie
        return {
            body: zombieRectAt(this.bodyRect(zombie), team, x, y, sink),
            attack: zombieRectAt(this.attackRect(zombie), team, x, y, sink),
        }
    }

    /**
     * Where it stands on the board, what `/hp` has its bar under: the middle of its shadow, which it has none of in water
     * (of its body, for one with no shadow at all), and the bottom of its body as it stands on the ground, whatever it sits
     * down or rises (sinkOf).
     */
    footing(zombie: ZombieSnapshot): { x: number, y: number } {
        const { body } = this.context.content.definitions.zombies[zombie.typeId], { x, y } = this.walkPlace ?? zombie
        const middle = this.presentation.shadow ? this.shadowX() + this.shadowSize.width / 2 : body.x + body.width / 2
        return { x: x + middle, y: y + body.y + body.height }
    }

    /** Zombie::mZombieRect (Zombie.bodyRect): its `body`, unless its view has its kind's. */
    protected bodyRect(zombie: ZombieSnapshot): Rect {
        return this.context.content.definitions.zombies[zombie.typeId].body
    }

    /** Zombie::GetZombieAttackRect's rect (Zombie.attackRect): its `attack`, unless its view has its kind's. */
    protected attackRect(zombie: ZombieSnapshot): Rect {
        return this.context.content.definitions.zombies[zombie.typeId].attack
    }

    /**
     * Where something falls off from on the board's layer: its track's place as the body is drawn, or `offset` from
     * the zombie's top left (turned round with one facing right) when the body draws no such track.
     */
    private dropPosition(layer: Node, trackId: string, offset: readonly [number, number]): { x: number, y: number } {
        const track = this.getTrackWorldPosition(trackId)
        if (track) return uiNode({ node: layer }).transform.convertToNodeSpaceAR(track)
        const at = layer.inverseTransformPoint(new Vec3(), this.node.worldPosition)
        return { x: at.x + mirrorX(offset[0], ZOMBIE_WIDTH, this.mirrored), y: at.y + offset[1] }
    }

    /** Zombie::DropHelm or DropShield: plays the armor's drop clip on the zombie. */
    armorDropped(slot: 'helm' | 'shield'): void {
        const drop = this.presentation[slot]?.clips?.drop
        if (!drop) return
        // Zombie::AddAttachedReanim: follows the zombie and plays the whole clip once.
        const node = uiNode({ name: 'HelmDrop', parent: this.root }).node
        this.attachments.add(node, drop.reanimId)
        const player = node.addComponent(ReanimPlayer)
        const dispose = () => { if (node.isValid) node.destroy() }
        void prepareClips([drop]).then(() => {
            if (node.isValid) showClip(player, drop, { onFinish: dispose })
        }).catch(error => {
            dispose()
            if (this.node.isValid) console.error('[Level] Failed to load helm drop animation', error)
        })
    }

    getTrackWorldPosition(trackId: string): Vec3 | null {
        // The part is on the body, or on what it carries (the flag's own track).
        return [...this.layers.shown].reverse().find(player => player.trackIds.includes(trackId))?.getTrackWorldPosition(trackId) ?? null
    }

    /**
     * The winner of a lost level (LevelGameOverPresenter), shown in `parent` with its shadow, walks on into the house:
     * `ticks` into the walk after an approach of `approachTicks`, at `y`.
     */
    syncGameOverWalk(zombie: ZombieSnapshot, parent: Node, ticks: number, y: number, approachTicks = 0): void {
        if (this.node.parent !== parent) this.node.setParent(parent)
        this.node.active = true
        // It leaves the board's layer, and its shadow the board's shadows with it, for a node of its own beside it.
        if (this.shadow && this.shadowFrame) {
            this.shadow.remove()
            this.shadow = undefined
            this.shadowNode = this.shadowBeside(this.shadowFrame, parent)
        }
        const shadow = this.shadowNode
        if (shadow) {
            if (shadow.parent !== parent) this.layShadow(shadow, parent)
            shadow.active = true
        }
        const player = this.player
        if (!player) return
        // The walk goes on from where the server left it, by the server's rule (walkZombie): the clip comes round by
        // its length while its frames, and the ground under them, are spread over its length less one; at its size.
        const { fps, timeSeconds } = this.playback(zombie, player), rate = fps / player.fps, cycle = player.durationSeconds, last = player.lastFrameTimeSeconds
        const start = timeSeconds + approachTicks / 100 * rate, time = start + ticks / 100 * rate
        const ground = this.presentation.parts.ground
        const groundAt = (seconds: number) => ground ? player.sampleTrack(ground, seconds % cycle / cycle * last)?.x ?? 0 : 0
        const distance = this.glided(ticks)
            ?? ((Math.floor(time / cycle) - Math.floor(start / cycle)) * (groundAt(cycle - 1e-9) - groundAt(0)) + groundAt(time) - groundAt(start)) * cycle / last
        this.walkPlace = { x: zombie.x - distance * this.scale, y }
        this.node.setPosition(this.walkPlace.x - 400, 300 - y)
        this.placeShadow()
        // Its player stands still with the lawn, so a blend it was in as the zombies won (one that had just stopped
        // eating) goes on by the game over's own ticks.
        const gone = approachTicks + ticks
        player.advanceBlend(Math.max(0, gone - this.gameOverTicks) / 100)
        this.gameOverTicks = gone
        player.seek(time % cycle)
    }

    /** How far it has gone in `ticks` of the game over's walk at a speed of its own; none for one that walks on its ground. */
    protected glided(_ticks: number): number | undefined {
        return undefined
    }

    destroy(): void {
        this.shadow?.remove()
        if (this.shadowNode?.isValid) this.shadowNode.destroy()
    }

    snapshot(entityId: number): LevelEntitySnapshot {
        return { kind: 'zombie', entityId, data: this.playbackSnapshot() }
    }

    restore(saved: LevelEntitySnapshot): Promise<void> {
        return this.restorePlayback(saved.data, `${saved.kind} ${saved.entityId} view data`)
    }

    /**
     * Where its body and the mower's driver are in their blends: what it keeps across a save, on the board (snapshot)
     * or off it (a street's zombie).
     */
    playbackSnapshot(): JsonObject {
        return jsonRoundTrip({ body: this.player?.snapshot() ?? null, mowerDriver: this.mowerDriver?.snapshot() ?? null }) as unknown as JsonObject
    }

    /** Its body and the mower's driver back where they were in their blends (playbackSnapshot); `name` is the data's, for its errors. */
    async restorePlayback(value: JsonObject, name: string): Promise<void> {
        const data = exact(value, ['body', 'mowerDriver'], name)
        const snapshot = { body: parseSavedPlayback(data.body), mowerDriver: parseSavedPlayback(data.mowerDriver) }
        // What it carries is shown again from the server's snapshot; the body keeps where it was in its blend.
        if (snapshot.body) await this.restorePlayer(this.layers.player(ZOMBIE_BODY_LAYER), 'ZombieAnimation', snapshot.body)
        this.mowerDriver = await this.restorePlayer(this.mowerDriver, 'MoweredDriver', snapshot.mowerDriver)
        if (snapshot.body?.attachmentTrackId && this.player && this.mowerDriver) {
            this.player.reattachAfterRestore(this.mowerDriver)
        }
        this.bodyClip = snapshot.mowerDriver
            ? ZOMBIE_CLIPS.mowered
            : snapshot.body
                ? Object.entries(this.clips()).find(([, clip]) => clip?.reanimId === snapshot.body!.id)?.[0] ?? null
                : null
        // What it has on goes back on the clip it came back to: off the board (a street's zombie) nothing shows it again.
        this.parts = -1
        this.posedAnimations = undefined
        if (this.latestZombie) this.applyParts(this.latestZombie)
    }

    private async restorePlayer(
        current: ReanimPlayer | null,
        name: string,
        snapshot: ReturnType<typeof parseSavedPlayback>,
    ): Promise<ReanimPlayer | null> {
        if (!snapshot) {
            if (current?.node.isValid) current.node.destroy()
            return null
        }
        await prepareReanims([snapshot.id])
        const player = current?.node.isValid ? current
            : uiNode({ name, parent: this.root, anchor: { x: 0, y: 1 } }).node.addComponent(ReanimPlayer)
        if (player.loadedId !== snapshot.id) {
            player.change(snapshot.id)
            const clip = this.clipFromReanim(snapshot.id)
            if (clip) this.place(player.node, clip.x, clip.y)
        }
        player.restore(snapshot)
        return player
    }

    private syncMowered(zombie: ZombieSnapshot): void {
        // Mowed before its body showed (put down on a running mower), or showing what its walk stands in for: its walk
        // for the driver to take.
        if (!this.player || this.mowedOnWalk(zombie)) {
            this.pose({ ...zombie, animations: { [ZOMBIE_BODY_LAYER]: { clip: ZOMBIE_CLIPS.walk, time: 0, rate: ASSET_FPS } } })
        }
        this.applyParts(zombie)
        // What it let go as it was mowed (Zombie::MowDown's DropFlag) is drawn no more; the body is posed no more.
        for (const layer of Object.keys(this.animation.layers)) if (layer !== ZOMBIE_BODY_LAYER && !zombie.animations[layer]) this.layers.hide(layer)
        this.player?.pause()
        const animation = this.clip(ZOMBIE_CLIPS.mowered)
        if (this.mowerDriver) {
            this.mowerDriver.seek(this.playback(zombie, this.mowerDriver).timeSeconds)
            if (this.player) this.player.seek(this.player.snapshot().timeSeconds)
            return
        }
        if (!this.player) return
        const driver = this.mowerDriver = uiNode({ name: 'MoweredDriver', parent: this.root }).node.addComponent(ReanimPlayer)
        showClip(driver, animation, {
            place: (player, clip) => this.place(player.node, clip.x ?? 0, clip.y ?? 0),
            playback: player => this.playback(zombie, player),
        })
        this.bodyClip = ZOMBIE_CLIPS.mowered
        this.player.attachToTrack(driver, attachmentTrack(animation))
        driver.pause()
    }

    /**
     * Mowed showing a clip its walk stands in for, with no walking snapshot between (a pole vaulter as it lands), so the
     * driver takes its walk.
     */
    protected mowedOnWalk(_zombie: ZombieSnapshot): boolean {
        return false
    }

    /**
     * How long its body blends into a clip it comes to from the one it is on (`bodyClip`): 0.2 s, or none for one
     * mowed, whose driver takes its body at once, nor for a winner taking its walk into the house (Zombie::WalkIntoHouse's
     * StartWalkAnim(0)). A view whose zombie changes clips at once has it so here.
     */
    protected bodyBlend(zombie: ShownZombie): number {
        return zombie.state === 'mowered' || this.won ? 0 : 0.2
    }

    /**
     * Shows the zombie's animation, each layer at its time. A body that comes to another clip changes to it where it is,
     * blending from the pose it had, so that what is on the zombie (a splat, a dropped helm) stays over it; what it
     * carries goes on the part of the body its clip names (a flag in its hand, drawn between the hand and the arm on the pole).
     * `board`: with what the board colors a zombie by; off it, whoever shows the picture colors it whole. This is all
     * there is to a zombie off the board.
     */
    protected pose(zombie: ShownZombie, board = true): void {
        // On the board, a frame of the tick the last one showed has the same layers and parts: they play on from there
        // until the next tick sets them right (LayerPlayers.show).
        if (board && zombie.animations === this.posedAnimations) return
        this.posedAnimations = board ? zombie.animations : undefined
        const changed = this.bodyClip !== body(zombie).clip
        // Every zombie is posed every tick: what its layers ask as they are shown is made once, of the zombie being posed.
        this.posing = zombie
        const asked = this.asked ??= {
            shown: layer => this.shown(layer, this.posing),
            options: {
                blend: (layer, clip, first) => first ? 0 : clip.blend ?? (layer === ZOMBIE_BODY_LAYER ? this.bodyBlend(this.posing) : 0),
                place: (layer, player, clip) => {
                    const at = layer === ZOMBIE_BODY_LAYER ? this.draw.position ?? this.drawnAt(this.bodyShift(this.posing), clip) : clip
                    if (player.node.parent === this.root) this.place(player.node, at.x ?? 0, at.y ?? 0)
                },
            },
        }
        asked.options.holdsStill = board
        this.layers.show(asked.shown, asked.options)
        if (changed) {
            this.bodyClip = body(zombie).clip
            this.parts = -1
        }
        this.applyParts(zombie)
        if (board && changed) {
            // A body changed to another Reanim has its tracks anew, without the shield's override.
            this.applyHitFlash(zombie, true)
            this.applyColor(zombie, true)
        }
        this.syncSink(zombie)
    }

    private applyParts(zombie: ShownZombie): void {
        const helmStage = armorStage(zombie.helmHealth, this.gameplay.helm), shieldStage = armorStage(zombie.shieldHealth, this.gameplay.shield)
        // Zombie::ShowDoorArms: an eating zombie lowers the shield arms; a dropped shield takes them away for good.
        const holdingShield = shieldStage >= 0 && zombie.state !== 'eating', own = this.ownParts(zombie)
        const pool = this.poolParts(zombie)
        // Zombie::TakeBodyDamage: a body that shows its damage, below two thirds of its health and below a third.
        const damage = this.presentation.bodyDamage, bodyStage = damage ? this.bodyStage(zombie) : 0, smokes = !!damage?.smoke && this.smokes(zombie)
        // Asked every frame: a number, where a string would be made anew each time. An armor's stage is -1 to 2.
        let signature = (zombie.hasHead ? 1 : 0) + (zombie.hasTongue ? 2 : 0) + (zombie.hasArm ? 4 : 0) + (holdingShield ? 8 : 0) +
            (helmStage + 1) * 16 + (shieldStage + 1) * 64 + (pool ? 256 : 0) + bodyStage * 512 + (smokes ? 2048 : 0)
        for (const [, visible] of own) signature = signature * 2 + (visible ? 1 : 0)
        signature = signature * 32 + own.length
        if (!this.player || signature === this.parts) return
        this.parts = signature
        const presentation = this.presentation, parts = presentation.parts
        const state = { hasHead: zombie.hasHead, hasTongue: zombie.hasTongue, hasArm: zombie.hasArm, helmStage, shieldStage, holdingShield, tube: !!pool }
        // Its kind's own parts first: any zombie's that share a track with them have the last word.
        for (const [tracks, visible] of [...own, ...zombiePartVisibility(presentation, state)]) this.player.setTracksVisible(tracks, visible)
        // Zombie::SetupWaterTrack (ReanimIgnoreColorOverride, ReanimIgnoreExtraAdditiveColor): the water round one with
        // its tube is drawn as it is, untinted and unlit.
        if (pool) {
            for (const track of pool.water) {
                if (this.player.trackIds.includes(track)) {
                    this.player.setTrackRenderOverride(track, { color: Color.WHITE, extraAdditive: false, extraAdditiveColor: Color.WHITE, offsetX: 0 })
                }
            }
        }
        if (presentation.damagedArmSprite) this.player.setTrackSpriteOverride(parts.upperArm, zombie.hasArm ? null : this.sprites[presentation.damagedArmSprite])
        for (const [track, sprites] of Object.entries(damage?.sprites ?? {})) {
            this.player.setTrackSpriteOverride(track, bodyStage === 0 ? null : this.sprites[sprites[bodyStage - 1]] ?? null)
        }
        this.syncSmoke(smokes ? damage!.smoke : undefined, zombie)
        // Zombie::TakeHelmDamage and TakeShieldDamage swap in the dented sprite below 2/3 and 1/3 health.
        for (const [armor, stage] of [[presentation.helm, helmStage], [presentation.shield, shieldStage]] as const) {
            if (!armor || stage < 0 || !parts.helms.includes(armor.track)) continue
            this.player.setTrackSpriteOverride(armor.track, stage === 0 ? null : this.sprites[armor.damagedSprites[stage - 1]])
        }
        this.putOnParts(zombie, this.player)
    }

    /** How damaged its body shows (ZombiePresentationDefinition.bodyDamage): 0, or 1 and 2 below two thirds and a third of its health. */
    protected bodyStage(zombie: ShownZombie): number {
        return damageIndex(zombie.health, zombie.maxHealth)
    }

    /** Whether it smokes (`bodyDamage.smoke`): below a third of its health. */
    protected smokes(zombie: ShownZombie): boolean {
        return damageIndex(zombie.health, zombie.maxHealth) === 2
    }

    /** Its smoke (AddAttachedParticle), at its place from where it is drawn, across its width on one facing right, for as long as it smokes. */
    private smoke?: Node
    private syncSmoke(smoke: NonNullable<ZombiePresentationDefinition['bodyDamage']>['smoke'], zombie: ShownZombie): void {
        if (!smoke) {
            this.smoke?.destroy()
            this.smoke = undefined
            return
        }
        if (this.smoke?.isValid) return
        this.smoke = uiNode({ name: 'Smoke', parent: this.root, position: { x: mirrorX(smoke.x, ZOMBIE_WIDTH, this.mirrored), y: -smoke.y } }).node
        ParticlePlayer.spawn({ parent: this.smoke, id: smoke.effect, x: 0, y: 0, seed: ((zombie as ZombieSnapshot).entityId ?? 0) >>> 0, unsaved: true, mirrored: this.mirrored })
        this.attachments.add(this.smoke)
    }

    /** The tracks only its kind shows or hides, shown or not: the flag zombie's arms, as it carries its flag or not. */
    protected ownParts(_zombie: ShownZombie): Array<[readonly string[], boolean]> {
        return []
    }

    /** What its view puts on its body beyond any zombie's parts, each time they change (applyParts). */
    protected putOnParts(_zombie: ShownZombie, _player: ReanimPlayer): void {}

    private color: 'normal' | 'chilled' | 'mindControlled' | 'mindControlledChilled' | 'burned' = 'normal'
    /** The opacity the board last gave it (sync). */
    private shownAlpha?: number
    /** What applyHitFlash last drew, and on which body. */
    private flashDrawn?: number
    private flashPlayer?: ReanimPlayer
    /** Zombie::IsWalkingBackwards: a zombie on the plants' side faces right. */
    private mirrored = false
    /** Its body is drawn turned round (syncFacing, turnedRound). */
    protected turned = false

    /**
     * Zombie::UpdateReanim: a zombie drawn turned round has its body mirrored (`m00 = -scale`) and further right
     * (turnedShift), at its size about ZOMBIE_PIVOT. Every body animation node is placed through here.
     */
    private place(node: Node, x: number, y: number): void {
        const scale = this.scale
        node.setPosition(x + (this.turned ? this.turnedShift : 0) + ZOMBIE_PIVOT.x * (1 - scale), y - ZOMBIE_PIVOT.y * (1 - scale))
        node.setScale(this.turned ? -scale : scale, scale, 1)
    }

    /** How much further right its body is drawn turned round: MIRRORED_SHIFT and its own offset (turnedOffsetX), at its size. */
    protected get turnedShift(): number {
        return (MIRRORED_SHIFT + (this.presentation.turnedOffsetX ?? 0)) * this.scale
    }

    /** Zombie::UpdateReanim's anOpposite: its body is drawn turned round, facing right on the plants' side. */
    protected turnedRound(zombie: ShownZombie): boolean {
        return zombie.team === 'plants'
    }

    /** A zombie that changes sides turns its body nodes around, as a dancer does to moonwalk in (turnedRound). */
    private syncFacing(zombie: ShownZombie): void {
        this.mirrored = zombie.team === 'plants'
        const turned = this.turnedRound(zombie)
        if (turned === this.turned) return
        const scale = this.scale, moved = turned ? this.turnedShift : -this.turnedShift
        this.turned = turned
        for (const node of [this.player?.node, this.root.getChildByName('MoweredDriver')]) {
            if (!node?.isValid) continue
            node.setPosition(node.position.x + moved, node.position.y)
            node.setScale(turned ? -scale : scale, scale, 1)
        }
    }

    /**
     * Zombie::DrawReanim draws a burned zombie black; otherwise a mind-controlled one purple, a chilled or frozen one
     * blue, and one both between the two (ReanimPlayer.setTint, entityTint).
     */
    private applyColor(zombie: ShownZombie, force = false): void {
        const cold = isCold(zombie)
        const color = zombie.state === 'burned' ? 'burned' : zombie.mindControlled ? cold ? 'mindControlledChilled' : 'mindControlled' : cold ? 'chilled' : 'normal'
        if (!this.player || color === this.color && !force) return
        this.color = color
        // What it carries is attached to the body's tracks, so it takes the body's colors.
        this.player.setColorOverride(color === 'burned' ? Color.BLACK : Color.WHITE)
        this.player.setTint(color === 'burned' ? undefined : entityTint(!!zombie.mindControlled, cold))
    }

    /**
     * Zombie::DrawReanim's hit highlight (mJustGotShotCounter), over its chill; the shield's own (mShieldJustGotShotCounter).
     * `force`: set it although it has not changed.
     */
    private applyHitFlash(zombie: ShownZombie, force = false): void {
        const shield = zombie.shieldHealth > 0 ? this.presentation.shield : undefined
        const burned = zombie.state === 'burned'
        // Each by its own counter: a hit on the shield leaves the body's highlight running, and one past it the shield's.
        const body = this.bodyFlashes(zombie) ? this.flash.body : 0
        const flash = shield ? this.flash.shield : 0, recoil = shield ? this.flash.recoil : 0
        // Most frames change nothing of it: the same flash on the same player is not set again.
        const drawn = ((body * 32 + flash) * 16 + recoil) * 4 + (shield ? 2 : 0) + (burned ? 1 : 0)
        if (!force && drawn === this.flashDrawn && this.player === this.flashPlayer) return
        this.flashDrawn = drawn
        this.flashPlayer = this.player
        const grayness = Math.min(255, body * 10)
        this.player?.setExtraAdditiveDraw(body > 0, new Color(grayness, grayness, grayness, 255))
        // Only where its clip draws the shield: a Mod's clip may leave it out.
        if (shield && this.player?.trackIds.includes(shield.track)) {
            const gray = Math.min(255, flash * 10)
            this.player.setTrackRenderOverride(shield.track, {
                color: burned ? Color.BLACK : flash > 0 ? new Color(gray, gray, gray) : Color.WHITE,
                extraAdditive: !burned && flash > 0,
                extraAdditiveColor: Color.WHITE,
                // mShieldRecoilCounter's 12 ticks take the shield from 3px to the right back to its place.
                offsetX: recoil / 4,
            })
        }
    }

    /** Zombie::DrawReanim: its body flashes as it is hit, unless its view has something else flash in its place. */
    protected bodyFlashes(_zombie: ShownZombie): boolean {
        return true
    }

    /**
     * Where it is drawn among the rest on the board: its presentation's `renderOffset`, unless its view has another
     * (LevelStage.zombieOrder).
     */
    drawnOffset(_zombie: ZombieSnapshot): number | undefined {
        return undefined
    }

    /** A picture of it in one color (a packet's gray): each of its players. */
    paint(color: Color): void {
        for (const player of this.players) player.setColorOverride(color)
    }

    /** The presentation's clip of a name, which a view may have its zombie show another in place of. */
    protected clip(name: string): ClientAnimationClip {
        const clips = this.clips(), fallback = CLIP_FALLBACKS[name]
        const clip = clips[name] ?? (fallback === undefined ? undefined : clips[fallback])
        if (!clip) throw new Error(`${this.typeId} has no ${name} animation`)
        return clip
    }

    private clips(): Record<string, ClientAnimationClip | undefined> {
        return this.context.content.animations.resolve(this.typeId)
    }

    /** The Reanim its clips show, loaded before the first, so its body changes to one at once; a Mod that shows others adds those. */
    protected playable(): string[] {
        return Object.values(this.clips()).flatMap(clip => typeof clip?.reanimId === 'string' ? [clip.reanimId] : [])
    }

    /** How long one of its Reanim is, in the frames of its own pace (12 a second): what a Mod times a clip of its own by. */
    protected ownFrames(reanimId: string): number {
        return ownFrames(reanimId)
    }

    private clipFromReanim(reanimId: string): ClientAnimationClip | undefined {
        return Object.values(this.clips()).find(value => value?.reanimId === reanimId)
    }

    /**
     * Zombie::AnimateChewSound and AnimateChewEffect: wall-nuts crumble softly, on the row's projectile layer, at (37, 40) from
     * the zombie chewing, as far lower as its body is drawn down (mBodyY: rising, in water; bodySunk), and its presentation's
     * `chewOffset` further. A zombie chewing another (Zombie::EatZombie) chews as on any plant, softly if it is mind-controlled.
     */
    static readonly chewed: StageEvent = (stage, event, world) => {
        const plant = world.plants.find(candidate => candidate.entityId === event.data.plantId)
        const zombie = world.zombies.find(candidate => candidate.entityId === event.data.zombieId)
        const presentation = plant ? stage.content.presentation.plants[plant.typeId] : undefined
        const nut = presentation?.chewParticle !== undefined
        void SoundSystem.play(nut || !plant && zombie?.mindControlled ? SoundEffect.ChompSoft : SoundEffect.Chomp, { foley: true })
        if (!nut || !zombie) return
        const tint = presentation!.visual.tint, offset = stage.content.presentation.zombies[zombie.typeId]?.chewOffset
        // A zombie facing right mirrors it across its width, and its debris flies the other way.
        const mirrored = zombie.team === 'plants', sunk = stage.view(zombie.entityId, ZombieView)?.bodySunk(zombie) ?? 0
        stage.particle(presentation!.chewParticle!, zombie.x + mirrorX(37 + (offset?.x ?? 0), ZOMBIE_WIDTH, mirrored), zombie.y + 40 + (offset?.y ?? 0) + sunk,
            renderOrder('projectile', zombie.row), tint ? new Color(...tint) : undefined, mirrored)
    }

    /**
     * Zombie::RiseFromGrave: PARTICLE_ZOMBIE_RISE on the row's particle layer (riseDirt), through the dirt of the grave in
     * the event's cell, with the grave's rumble; out of a grave in water none of these, its splash its own as it comes
     * (riseOutOfWater, zombieSplashed).
     */
    static readonly rose: StageEvent = (stage, event, world) => {
        const { row, column } = event.data
        if (isWaterCell(stage.terrain, Number(row), Number(column))) return
        void SoundSystem.playSounds(stage.graveRise.sounds)
        const zombie = world.zombies.find(candidate => candidate.entityId === event.data.entityId)
        if (!zombie) return
        const grave = graveAt(world.gridItems, zombie.row, Number(event.data.column)) as GraveSnapshot | undefined
        const dirt = riseDirt(zombie, stage.content.presentation.zombies[zombie.typeId].shadow, grave?.offsetX ?? 0)
        stage.particle(stage.graveRise.particle, dirt.x, dirt.y, renderOrder('particle', zombie.row), undefined, dirt.mirrored)
    }

    /** Zombie::EatPlant and EatZombie gulp the last bite. */
    static readonly ate: StageEvent = () => { void SoundSystem.play(SoundEffect.Gulp) }

    /** Zombie::ApplyChill plays FOLEY_FROZEN on the first chill. */
    static readonly chilled: StageEvent = () => { void SoundSystem.play(SoundEffect.Frozen, { foley: true }) }

    /** Zombie::UpdateZombieGroan: FOLEY_BRAINS from one with its tongue out (mVariant), FOLEY_GROAN from the rest. */
    static readonly groaned: StageEvent = (_stage, event, world) => {
        const zombie = world.zombies.find(candidate => candidate.entityId === event.data.entityId)
        void SoundSystem.play(zombie?.hasTongue ? SoundEffect.Brains : SoundEffect.Groan, { foley: true })
    }

    /** Zombie::PlayDeathAnim: it falls. */
    static readonly fell: StageEvent = () => { void SoundSystem.play(SoundEffect.ZombieFalling1, { foley: true, pitchRange: 10 }) }

    /** Zombie::MowDown: squashed by a mower (FOLEY_SPLAT). */
    static readonly mowered: StageEvent = () => { void SoundSystem.play(SoundEffect.Splat, { foley: true }) }

    /** Zombie::DropHelm and DropShield: the armor falls as its effect, with its sound and reanim unless bypassed. */
    static readonly armorDropped: StageEvent = (stage, event, world) => {
        const entityId = event.data.entityId, slot = event.type === 'zombieHelmDropped' ? 'helm' : 'shield'
        if (typeof entityId !== 'number' || event.data.silent === true) return
        // Zombie::DropHelm takes the track where it is this tick, as the parts do: heard once the frame is drawn, the
        // view has the zombie there (one rising from a grave is higher now), or as it last was if it is gone.
        const view = stage.view(entityId, ZombieView), zombie = view?.latestZombie
        const armor = view && zombie && stage.content.presentation.zombies[view.typeId]?.[slot]
        if (!armor) return
        if (event.data.bypassed !== true) {
            view.armorDropped(slot)
            void SoundSystem.playSounds(armor.dropSounds)
        }
        const at = view.dropPosition(stage.layer, armor.track, armor.offset)
        // One above the zombie; one facing right sheds its armor the way it faces.
        stage.spawnParticle(stage.zombieOrder(zombie.row, zombie.typeId) + 1, { id: armor.effect, mirrored: zombie.team === 'plants', ...at })
    }

    /**
     * Zombie::DropHead, DropArm and DropFlag: the part flies off from where it is on the body, with its sounds; in water
     * (`inWater`) a head as its drop has it there (`poolEffect`), and an arm only with its sounds (SetupReanimForLostArm).
     */
    static readonly partDropped: StageEvent = (stage, event, world) => {
        const { entityId, typeId, part } = event.data
        if (typeof entityId !== 'number' || typeof typeId !== 'string' || (part !== 'head' && part !== 'arm' && part !== 'flag')) return
        // As the helm: by the view, which has the zombie as it last was once it is gone (a mowed one).
        const view = stage.view(entityId, ZombieView), zombie = view?.latestZombie
        const drop = zombie && stage.content.presentation.zombies[typeId]?.drops[part]
        if (!view || !zombie || !drop) return
        const inWater = event.data.inWater === true
        if (part === 'arm' && inWater) {
            void SoundSystem.playSounds(drop.sounds)
            return
        }
        // A zombie facing right: its part flies off the way it faces, as its body is drawn. (The original keeps the
        // part's flight for a mind-controlled zombie.)
        const mirrored = zombie.team === 'plants', tint = entityTint(!!zombie.mindControlled, isCold(zombie))
        // One above the zombie, or one under it (the dancer's head).
        stage.spawnParticle(stage.zombieOrder(zombie.row, typeId) + (drop.behind ? -1 : 1), {
            id: event.data.mowered === true ? drop.moweredEffect ?? drop.effect : inWater ? drop.poolEffect ?? drop.effect : drop.effect,
            ...view.dropPosition(stage.layer, drop.track, drop.offset),
            // The pole vaulter's own head and a bare hand are swapped in.
            spriteOverride: drop.image,
            // Zombie::OverrideParticleColor keeps a mind-controlled zombie's parts purple, a chilled one's blue.
            tint: tint && new Color(tint.r, tint.g, tint.b, 255),
            extraAdditive: !!tint,
            // Zombie::OverrideParticleScale: at the zombie's size, and the drop's own (ZombieDrop.scale).
            ...(view.scale * (drop.scale ?? 1) === 1 ? {} : { scale: view.scale * (drop.scale ?? 1) }),
            mirrored,
        })
        void SoundSystem.playSounds(drop.sounds)
    }

    /**
     * Zombie::ApplyBurn leaves a charred zombie that crumbles at its own pace, in the zombie's place among what is
     * drawn. One that walked right crumbles flipped and 60 further right. The zombie is gone by then.
     */
    static readonly charred: StageEvent = (stage, event) => {
        const { x, y, row, rate, entityId, typeId } = event.data
        if (typeof x !== 'number' || typeof y !== 'number' || typeof row !== 'number' || typeof rate !== 'number' || typeof entityId !== 'number') return
        const mirrored = event.data.team === 'plants'
        const order = stage.zombieOrder(row, typeof typeId === 'string' ? typeId : undefined)
        const clip = typeof typeId === 'string' ? stage.content.presentation.zombies[typeId]?.charred : undefined
        playRemains(stage, 'CharredZombie', clip ?? 'pvz:charred', x + (mirrored ? CHARRED_MIRRORED_SHIFT : 0), y, order, entityId, { rateScale: rate, mirrored })
    }

    /** Zombie::PlayZombieAppearSound: what is heard as one comes on, however it does (a zomboni's engine). */
    static readonly appeared: StageEvent = (stage, event) => {
        void SoundSystem.playSounds(stage.content.presentation.zombies[String(event.data.typeId)]?.appearSounds)
    }

    /** Zombie::TakeBodyDamage: what is heard of a hit that reached its body (a zomboni's metal). */
    static readonly hit: StageEvent = (stage, event, world) => {
        if (event.data.body !== true) return
        const zombie = world.zombies.find(candidate => candidate.entityId === event.data.entityId)
        if (zombie) void SoundSystem.playSounds(stage.content.presentation.zombies[zombie.typeId]?.hitSounds)
    }

    /** Zombie::MowDown for a zombie that is not flattened (mowerPuff). */
    static readonly puffed: StageEvent = (stage, event) => {
        const { x, y, row, zombieId, typeId } = event.data
        if (typeof x !== 'number' || typeof y !== 'number' || typeof row !== 'number' || typeof zombieId !== 'number') return
        mowerPuff(stage, x, y, stage.zombieOrder(row, typeof typeId === 'string' ? typeId : undefined), zombieId)
    }

    /**
     * Zombie::PoolSplash, going into water or coming out of it: REANIM_SPLASH at four fifths of its size, as many times
     * as wide as its `water.splashWidth` has it (its sled's, `sled`: ZombiePresentationDefinition.sled), which the original
     * has none of, and PARTICLE_PLANTING_POOL one above the zombie, with FOLEY_ZOMBIESPLASH going in and FOLEY_PLANT_WATER
     * coming out. One that jumps into it (`dive`: UpdateZombieSnorkel's, UpdateZombieDolphinRider's, diveSplash) has a wider
     * splash about its droplets at `x`, turned round for one facing right (`team`), with FOLEY_ZOMBIE_ENTERING_WATER.
     */
    static readonly splashed: StageEvent = (stage, event) => {
        const { x, y, row, entityId, typeId, into, dive, sled, team } = event.data
        if (typeof x !== 'number' || typeof y !== 'number' || typeof row !== 'number' || typeof entityId !== 'number') return
        const sound = dive === true ? SoundEffect.ZombieEnteringWater : into === true ? SoundEffect.ZombieSplash : SoundEffect.PlantWater
        const order = stage.zombieOrder(row, typeof typeId === 'string' ? typeId : undefined) + 1
        const look = typeof typeId === 'string' ? stage.content.presentation.zombies[typeId] : undefined
        const width = sled === true ? look?.sled?.water.splashWidth : look?.water?.splashWidth
        if (dive === true) waterSplash(stage, team === 'plants' ? { ...DIVE_SPLASH, right: -DIVE_SPLASH.right! } : DIVE_SPLASH, sound, x, y, order, entityId)
        else waterSplash(stage, { ...POOL_SPLASH, width: width ?? POOL_SPLASH.width }, sound, x + 60, y, order, entityId)
    }
}

/** Zombie::DrawReanim and OverrideParticleColor: chilled or frozen (mChilledCounter, mIceTrapCounter), drawn blue. */
const isCold = (zombie: Pick<ShownZombie, 'chilled' | 'frozen'>): boolean => !!zombie.chilled || !!zombie.frozen

/** Zombie::ApplyBurn's shift for a charred zombie walking right, drawn mirrored. */
const CHARRED_MIRRORED_SHIFT = 60

/** How far ahead of its body's the foam under a shield is (17 of its frames, at 12 a second), so that the two do not foam as one. */
const SHIELD_FOAM_PHASE_TICKS = 142

/**
 * What a zombie drawn without a clip of its animation shows in its place (assertPresented's SPARED): a fall for the
 * super long death and one in water, a walk for a swim (a Mod's zombie that takes the plain zombie's animation).
 */
const CLIP_FALLBACKS: Readonly<Record<string, string>> = {
    [ZOMBIE_CLIPS.superLongDeath]: ZOMBIE_CLIPS.death, [ZOMBIE_CLIPS.waterDeath]: ZOMBIE_CLIPS.death, [ZOMBIE_CLIPS.swim]: ZOMBIE_CLIPS.walk,
}

/** What a zombie's body plays. */
const body = (zombie: ShownZombie) => zombie.animations[ZOMBIE_BODY_LAYER]

/** -1 without the armor or once it is gone, otherwise its damage index. */
function armorStage(health: number, armor: { readonly health: number } | undefined): number {
    return !armor || health <= 0 ? -1 : damageIndex(health, armor.health)
}

/** The sprites a zombie swaps in as it takes damage: its dented helm and shield, its bare arm, its enraged head. */
function swapSprites(zombie: ZombiePresentationDefinition): string[] {
    return [...zombie.helm?.damagedSprites ?? [], ...zombie.shield?.damagedSprites ?? [], ...zombie.damagedArmSprite ? [zombie.damagedArmSprite] : [],
        ...zombie.enragedHead ? [zombie.enragedHead.sprite] : [], ...Object.values(zombie.bodyDamage?.sprites ?? {}).flat()]
}
