import { clipNamed } from '@/client/reanim/clips'
import { loadedReanim, prepareReanims } from '@/client/reanim/ReanimAssets'
import { Color, type Node, Sprite } from 'cc'
import type { ClientAnimationClip } from '@/client/content/ClientAnimationRegistry'
import type { AttachedShadow } from '@/client/level/BoardShadows'
import { cellFloat, waterFloat } from '@/shared/content/levelHelpers'
import { boardToLayer, type Content, type EntityView, type LevelStage, plantShadow, type StageEvent } from '@/client/level/LevelStage'
import { ReanimPlayer } from '@/client/reanim/ReanimPlayer'
import { entityTint } from '@/client/view/tints'
import { IceTrapView } from '@/client/view/IceTrapView'
import { mowerPuff } from '@/client/level/remains'
import { POOL_SPLASH, waterSplash } from '@/client/level/waterSplash'
import { ParticlePlayer } from '@/client/particle/ParticlePlayer'
import { SoundEffect, SoundSystem } from '@/client/sound/SoundSystem'
import { EntityAttachments } from '@/client/view/EntityAttachments'
import { EntityHold } from '@/client/view/EntityHold'
import { type LayerClips, LayerPlayers, type LayerShown, ownFrames, shownLayer } from '@/client/view/layerPlayback'
import { uiNode } from '@/client/view/uiNode'
import { type BoardDefinition, PLANT_BLINK_LAYER, type PlantAnimationDefinition, type Rect, type TerrainTable } from '@/shared/content/gameplay'
import { animateCurveFloat } from '@/shared/content/animation'
import { PLANT_WAKE_TICKS } from '@/shared/content/plantKinds'
import { plantAttack, plantRectAt } from '@/shared/content/hitRects'
import { plantInWater } from '@/shared/content/planting'
import { type ReanimKeyframe, sampleReanimTrack } from '@/shared/content/reanim'
export type { LayerShown } from '@/client/view/layerPlayback'
import { isAboveRows, type RenderLayer, renderOrder } from '@/shared/content/renderOrder'
import { type AnimatedPlant, stepPlantAnimation } from '@/shared/content/plantAnimation'
import type { LayerState } from '@/shared/content/animation'
import { offBoardRandom } from '@/client/view/offBoard'
import { PLANT_WIDTH, plantTeam } from '@/shared/content/teams'
import { type PlantSnapshot, type WorldSnapshot } from '@/shared/protocol/index'
import { plantDefinition } from './definitions'

/**
 * A plant as a view shows it: what its layers play. On the board it is the server's whole snapshot; off it (the
 * almanac, a packet's picture) there is nothing else to it but the countdown to its blink, which its view keeps on
 * with the rest (advance), and the phase of its kind it is in there (`own.phase`, PlantAnimationDefinition.offBoard).
 */
export type ShownPlant = Partial<PlantSnapshot> & Pick<PlantSnapshot, 'typeId'> & Pick<AnimatedPlant, 'blinkTicks'>
/** How a view draws its plant, where that is not the board's way. */
export interface PlantDraw {
    /** Where the plant goes in its node, in place of where each of its clips has it. */
    position?: { x: number, y: number }
    /** Its size, in place of the presentation's. */
    scale?: number
    /** `false`: without its shadow. */
    shadow?: boolean
}
export interface PlantViewContext {
    node: Node
    content: Content
    /** Off the board, what it shows from the start, which its view keeps animating (advance). */
    plant: ShownPlant
    /** The board it is on; none off the board (offBoard.ts). */
    stage?: LevelStage
    draw?: PlantDraw
}

/** Reanimation::StartBlend(20): a layer that changes its clip blends from the pose it had, unless the clip says how long. */
const BLEND_SECONDS = 0.2
/** The point LawnMoweredZombie's locator turns a zombie about, its foot, in the zombie's own y-up units. */
const MOWERED_ZOMBIE_FOOT = { x: 50, y: -117 }
/** A plant turns about the middle of its base instead, from its top left in board units. */
const MOWED_PLANT_FOOT = { x: PLANT_WIDTH / 2, y: 80 }
/** Plant::UpdateReanim stretches a waking plant on its base, 80 below its top left (stretchWaking). */
const WAKE_BASE = 80

/**
 * A plant, drawn by its animation (PlantDefinition.animation): a player for each of its layers, showing the clip the
 * layer is on at its time into it. The pictures are the presentation's clip of the same name, which may be as long as
 * it likes: a loop goes at the given rate and comes round by its own length, and a clip played once is stretched over
 * the time it is given.
 *
 * On the board the server keeps the animation and `sync` follows its snapshots, with what else the board does to a
 * plant; off the board the view keeps it itself (`advance`), by the same rules (shared/content/plantAnimation). Either
 * way `pose` shows it. What only some plants do is their kind's view's (PlantDefinition.kind, its presentation's
 * `view`: ShooterView, ProducerView, ...), which reads what its server class shows of its own (`own`).
 */
export class PlantView implements EntityView<PlantSnapshot> {
    /** Effects that belong to the plant, such as Mod-added marks. */
    readonly attachments = new EntityAttachments()
    protected readonly animation: PlantAnimationDefinition
    /** The layers' players are in it, over the shadow: a view moves the plant's picture by it. */
    protected root!: Node
    private layers!: LayerPlayers
    /** The bite or production glow (Plant::mEatenFlashCountdown) of the frame being drawn. */
    protected flash = 0
    private highlighted = false
    /** It is drawn tinted (entityTint), so its players are tinted again once it is not. */
    private hasTint = false
    /** Mowed, it is frozen as it stood for its squashing. */
    private frozen = false
    /**
     * Its shadow's node and the size of the shadow's picture, which `pose` sizes it by (placeShadow); `board`, the
     * board's hold on it (BoardShadows.attach), on the board.
     */
    private shadow?: { node: Node, width: number, height: number, board?: AttachedShadow }
    /** The ice it stands in while a hostile ice-shroom has it frozen, around its layers; on the board only. */
    private ice?: IceTrapView
    /** What another plant holds it with, drawn on it, once one does (hold). */
    private held?: EntityHold
    /** Its own particles stand still while it is frozen (syncFrozen). */
    private particlesPaused = false
    /** It was drawn waking (stretchWaking), so its layers are put back on their base once it is not. */
    private stretched = false
    /** Off the board, the ticks it has floated (floatOffBoard) and where its node was before it did. */
    private offBoardTicks = 0
    private offBoardY?: number
    /**
     * Put down in play, not one there as the board is shown quietly (LevelStage.quiet: as the level opens or loads):
     * put down asleep, it blends into its sleep from its own clips' start (startingPose). Its view is made in the frame.
     */
    private readonly putDown: boolean

    constructor(protected readonly context: PlantViewContext) {
        const animation = context.content.definitions.plants[context.plant.typeId].animation
        if (!animation) throw new Error(`Plant has no animation for its view: ${context.plant.typeId}`)
        this.animation = animation
        this.putDown = !(context.stage?.quiet ?? true)
    }

    async initialize(): Promise<void> {
        const { node, content, plant, draw, stage } = this.context
        // Plant::DrawShadow skips a few plants, such as the grave buster: those have no shadow in their presentation.
        const frame = draw?.shadow !== false && this.presentation.shadow && await plantShadow(content, stage)
        if (frame && node.isValid) {
            const { node: shadow, sprite } = uiNode({ name: 'PlantShadow', parent: node, anchor: { x: 0, y: 1 }, sprite: { frame, sizeMode: Sprite.SizeMode.RAW, trim: false } })
            this.shadow = { node: shadow, width: frame.originalSize.width, height: frame.originalSize.height, board: stage?.shadows.attach(sprite!) }
            this.placeShadow(plant)
        }
        // Every clip is in memory from here on, so a layer changes to one at once.
        const ids = this.playable()
        if (this.context.stage) ids.push(clipNamed(this.context.content.presentation.clips, 'pvz:mowered').reanimId)
        await prepareReanims(ids)
        if (!node.isValid) return
        this.root = uiNode({ name: 'Layers', parent: node }).node
        // Tracks a clip of the plant draws alone (the potato mine's light) are left to it by the others.
        const alone = Object.keys(this.animation.clips).flatMap(name => this.clips[name]?.onlyTracks ?? [])
        this.layers = new LayerPlayers(this.root, [...Object.keys(this.animation.layers), ...(this.animation.blink ? [PLANT_BLINK_LAYER] : [])], alone)
        // Plant::PlantInitialize starts its body on its own clip, and SetSleeping, for one put down asleep, blends it from
        // there into its sleep (StartBlend(20)): its layers show their own clips' start first, and blend from it.
        if (this.putDown && plant.asleep) this.pose({ ...plant, animations: this.startingPose() })
        this.pose(plant)
        if (!stage) return
        const look = content.presentation.iceTrap, at = this.presentation.iceTrap ?? look.plant
        if (!at) return
        const ice = await IceTrapView.create(node, this.root, look, at)
        if (node.isValid) this.ice = ice
    }

    protected get presentation() { return plantDefinition(this.context.content.presentation, this.context.plant.typeId) }

    /** Its layers as Plant::PlantInitialize starts them, each on its own clip (`layers`) at its start, held there. */
    private startingPose(): Record<string, LayerState> {
        const layers = Object.entries(this.animation.layers).flatMap(([layer, clip]) => clip === null ? [] : [[layer, { clip, time: 0, rate: 0 }] as const])
        return Object.fromEntries(layers)
    }

    /** The first layer's player: the others are on its parts. */
    protected get body(): ReanimPlayer { return this.layers.player(Object.keys(this.animation.layers)[0]) }

    /** The players of the layers it shows, for whoever shows a picture of the plant (a packet stills and colors them). */
    get players(): ReanimPlayer[] { return this.layers.shown }

    /**
     * Its body and attack rects, the ones the server goes by (plantRectAt: Plant::GetPlantRect, GetPlantAttackRect;
     * plantAttack), on the board where `plant` has it stand as the frame draws it, not in the server's whole pixels: what
     * `/hitboxes` outlines. No attack rect for one without.
     */
    hitRects(plant: PlantSnapshot): { body: Rect, attack?: Rect } {
        const definition = this.context.content.definitions.plants[plant.typeId], team = plantTeam(plant), attack = plantAttack(definition)
        return { body: plantRectAt(definition.body, team, plant.x, plant.y), ...attack ? { attack: plantRectAt(attack, team, plant.x, plant.y) } : {} }
    }

    /** Where it stands on the board, what `/hp` has its bar under: the middle of its place in its cell, and the bottom of its body. */
    footing(plant: PlantSnapshot): { x: number, y: number } {
        const { body } = this.context.content.definitions.plants[plant.typeId]
        return { x: plant.x + PLANT_WIDTH / 2, y: plant.y + body.y + body.height }
    }

    private get clips(): Record<string, ClientAnimationClip | undefined> {
        const { content, plant } = this.context
        return content.animations.resolve(plant.typeId)
    }

    /** The presentation's clip of a name. */
    protected clip(name: string): ClientAnimationClip {
        const clip = this.clips[name]
        if (!clip) throw new Error(`Missing plant clip ${name}: ${this.context.plant.typeId}`)
        return clip
    }

    /**
     * The Reanim its layers may show, loaded before the first: the animation's clips and what the presentation shows in
     * their place off the board, and a Mod that shows others adds those.
     */
    protected playable(): string[] {
        return Object.keys(this.animation.clips).map(name => this.clip(name).reanimId)
    }

    /** How long one of its Reanim is, in the frames of its own pace (12 a second): what a Mod times a clip of its own by. */
    protected ownFrames(reanimId: string): number {
        return ownFrames(reanimId)
    }

    /**
     * What a layer shows: the clip the plant has it on; nothing for a layer it has nothing on. A Mod shows another clip
     * in its place here, loaded by `playable`.
     */
    protected shown(layer: string, plant: ShownPlant): LayerShown | undefined {
        const state = plant.animations?.[layer]
        // A Mod's clip that is not the animation's is a loop of its own length.
        return state && shownLayer(state, plant.animations, this.layerClips)
    }

    /**
     * Each layer on what it shows and at its time; a layer with nothing to show, or hidden, is not drawn. This is all
     * there is to a plant off the board.
     */
    pose(plant: ShownPlant): void {
        const { draw, stage } = this.context
        // On the board, a frame of the tick the last one showed has the same layers: they play on from there until the
        // next tick sets them right (LayerPlayers.show), and only the colors and the shadow are of the frame.
        const again = !!stage && plant.animations !== undefined && plant.animations === this.posedAnimations
        this.posedAnimations = stage ? plant.animations : undefined
        if (!again) {
            this.layers.show(name => this.shown(name, plant), {
                blend: (_name, clip, first) => first ? 0 : clip.blend ?? BLEND_SECONDS,
                // The bottom layer at its place and size; another on no part, at its own place.
                place: (_name, player, clip, first) => {
                    const own = draw?.position ?? clip, scale = first ? draw?.scale ?? this.presentation.scale : 1
                    player.node.setPosition(own.x ?? 0, own.y ?? 0)
                    player.node.setScale(scale, scale, 1)
                },
                basePose: (clip, track) => this.basePose(clip, track),
                holdsStill: !!stage,
            })
            // Plant::DoBlink hides the eyes under the blink, for as long as it is shown.
            const blinking = this.shown(PLANT_BLINK_LAYER, plant) !== undefined
            for (const name of Object.keys(this.animation.layers)) {
                const clip = plant.animations?.[name] && this.clip(plant.animations[name].clip)
                if (clip && !clip.onlyTracks) this.layers.player(name).setTracksVisible(this.presentation.parts?.eyes ?? [], !blinking)
            }
        }
        // On the board and off it (the almanac): the layers over the first are on its parts, so its colors reach them all.
        if (this.body.loadedId) this.body.setColorOverride(this.tinted())
        this.placeShadow(plant)
    }

    /** Plant::DrawShadow: the board's plant shadow at the presentation's place, about its middle at `shadowScale`. */
    private placeShadow(plant: ShownPlant): void {
        const shadow = this.shadow, place = this.presentation.shadow
        if (!shadow?.node.isValid || !place) return
        const scale = this.shadowScale(plant)
        shadow.node.setPosition(place.x + shadow.width * (1 - scale) / 2, place.y - shadow.height * (1 - scale) / 2 - this.shadowDrop(plant), -1)
        shadow.node.setScale(scale, scale, 1)
    }

    /** How much lower than its place its shadow lies: a kind's view has it stay on the ground under one in the air (the squash's). */
    protected shadowDrop(_plant: ShownPlant): number {
        return 0
    }

    /** How big its shadow is: the presentation's `scale`; a kind's view sizes it by its state (the sun-shroom's). */
    protected shadowScale(_plant: ShownPlant): number {
        return this.presentation.shadow?.scale ?? 1
    }

    /** The row it is drawn with (Plant::CalcRenderOrder's mRow): its own, unless its kind's view says (a nut rolling down). */
    drawnRow(plant: PlantSnapshot): number {
        return plant.row
    }

    /** The layer it is drawn among, when its kind's view has it elsewhere than the presentation does (a squash in its leap). */
    drawnLayer(_plant: PlantSnapshot): RenderLayer | undefined {
        return undefined
    }

    /**
     * A field of what only its kind shows (PlantSnapshot.own, its server class's snapshotOwn; off the board, the phase
     * it is shown in), read by `read` (a check of shared/validate); none where its kind shows none.
     */
    protected own<T>(plant: ShownPlant, field: string, read: (value: unknown, name: string) => T): T | undefined {
        const value = plant.own?.[field]
        return value === undefined ? undefined : read(value, `${plant.typeId}.own.${field}`)
    }

    /** The plant's clips, for what a layer shows (shownLayer): made once, as it is asked for every layer every frame. */
    /** The layers the board last posed it on (pose): a snapshot's, new each tick. */
    private posedAnimations: ShownPlant['animations']

    private readonly layerClips: LayerClips = {
        picture: name => this.clip(name), played: name => this.animation.clips[name],
        frames: reanimId => ReanimPlayer.frames(reanimId) ?? 0,
    }

    /** The pose a clip says its part is attached from (the first frame of the part in another of the plant's clips), when it does. */
    private basePose(clip: ClientAnimationClip, track: string): ReanimKeyframe | undefined {
        if (!clip.attachmentBase) return undefined
        const pose = ReanimPlayer.firstPose(this.clip(clip.attachmentBase).reanimId, track)
        if (!pose) throw new Error(`${clip.reanimId} is attached from a part ${clip.attachmentBase} does not have: ${track}`)
        return pose
    }

    /**
     * Off the board: its animation goes on by `ticks` by the rules the server animates a plant by (stepPlantAnimation),
     * from where Plant::PlantInitialize has one not in play start (offBoard.ts), and is posed.
     */
    advance(ticks: number): void {
        const { stage, plant } = this.context
        if (stage) throw new Error(`A plant on the board is animated by the server: ${plant.typeId}`)
        // Its blink goes by the phase of its kind it is shown in (`blink.phases`: an armed potato mine's).
        const own = plant.own?.phase, phase = typeof own === 'string' ? own : undefined
        for (let tick = 0; tick < ticks; tick++) stepPlantAnimation(this.animation, plant, offBoardRandom, { phase })
        this.pose(plant)
        this.floatOffBoard(ticks)
    }

    /**
     * PlantDrawHeightOffset off the board: an aquatic plant (one its seed plants in water only, the almanac's lily pad)
     * floats as its own ticks go, where the original's go by LawnApp::mAppCounter.
     */
    private floatOffBoard(ticks: number): void {
        const { node, content, plant } = this.context
        const seed = content.definitions.seeds[plant.typeId]
        if (seed?.kind !== 'plant' || seed.placement !== 'water' || !node.isValid) return
        this.offBoardTicks += ticks
        this.offBoardY ??= node.position.y
        node.setPosition(node.position.x, this.offBoardY - waterFloat(0, 0, this.offBoardTicks))
    }

    /**
     * The plant on the board for a frame: where it stands, facing its side's way, and what the board does to any plant
     * (a mowed one is squashed, a chilled one is blue and slow, the shovel over it lights it). `onBoard` shows the
     * plant itself.
     */
    sync(plant: PlantSnapshot, world: WorldSnapshot): void {
        const { node } = this.context
        this.flash = this.flashed(plant, world.gameplayTick)
        this.syncFrozen(plant, world)
        // A mowed plant stays as it stood.
        if (plant.state === 'mowered') { this.squash(plant); return }
        // A plant on the zombies' side faces left, mirrored across its width. In water it floats, its shadow with it
        // (PlantDrawHeightOffset, which Plant::DrawShadow is drawn by too).
        const mirrored = plant.team === 'zombies', at = boardToLayer(plant.x + (mirrored ? PLANT_WIDTH : 0), plant.y)
        const { terrain } = this.context.stage!, off = this.inWater(terrain, plant)
        if (off) node.setPosition(at.x + off.x, at.y - off.y)
        else node.setPosition(at.x, at.y - cellFloat(terrain, plant.row, plant.column, world.gameplayTick) + this.rise(plant))
        node.setScale(mirrored ? -1 : 1, 1, 1)
        this.onBoard(plant, world)
        // A plant mind-controlled draws purple, one chilled by a hostile snow pea or frozen by a hostile ice-shroom blue
        // (its slower or stopped animation is the server's). Its players are revisited every frame while tinted, since a
        // layer may start a new clip, and once more as it thaws. Its layers alone: what holds it (a tangle kelp's vines)
        // keeps its own colors, as on a zombie.
        const tint = entityTint(!!plant.mindControlled, (plant.chilledTicks ?? 0) > 0 || !!plant.frozen)
        if (tint || this.hasTint) for (const player of this.root.getComponentsInChildren(ReanimPlayer)) player.setTint(tint)
        this.hasTint = !!tint
        if (this.highlighted) this.glow()
    }

    /**
     * Where its kind's view has it in a cell of the water, right of and down from its place; none of any other, which
     * floats there (PlantDrawHeightOffset).
     */
    protected inWater(_terrain: TerrainTable, _plant: PlantSnapshot): { readonly x: number, readonly y: number } | undefined {
        return undefined
    }

    /** PlantDrawHeightOffset: how much higher than elsewhere a cell of the board has it drawn (a spikeweed's); none of every plant's. */
    riseAt(_board: Pick<BoardDefinition, 'rows'>, _terrain: TerrainTable, _row: number, _column: number): number {
        return 0
    }

    private rise(plant: PlantSnapshot): number {
        const { content, stage } = this.context
        return this.riseAt(content.definitions.boards[stage!.level.board], stage!.terrain, plant.row, plant.column)
    }

    /**
     * A frozen plant in its ice, which is in its node, so it turns with it (a mowed plant has none, nor one in water,
     * plantInWater, as a zombie there: Zombie::DrawIceTrap, nor one whose presentation says so); what plays on it
     * stands still with it, as its animation does on the server: the particles that belong to it (a grave buster's
     * chewing, a Mod's), looked at every frame it is frozen and once more as it thaws.
     */
    private syncFrozen(plant: PlantSnapshot, world: WorldSnapshot): void {
        const frozen = !!plant.frozen, { content, stage } = this.context
        this.ice?.sync(frozen && !plantInWater(content.definitions.plants, stage!.terrain, world.plants, plant))
        if (!frozen && !this.particlesPaused) return
        for (const player of this.context.node.getComponentsInChildren(ParticlePlayer)) player.setPaused(frozen)
        this.particlesPaused = frozen
    }

    /** How much it flashes on the board at `tick` (EntityFlashes.plant): bitten, hit; a producer's view adds its glow. */
    protected flashed(plant: PlantSnapshot, tick: number): number {
        return this.context.stage?.flashes.plant(plant.entityId, tick) ?? 0
    }

    /**
     * What another plant holds it with (`clip`, its place from where a plant is drawn) is drawn on it from now on, `ticks`
     * into it; the plant that holds it says so each frame.
     */
    hold(clip: ClientAnimationClip, ticks: number): void {
        const { node } = this.context
        this.held ??= new EntityHold(node, this.attachments, clip, ticks, () =>
            this.held!.player.node.setPosition(clip.x ?? 0, (clip.y ?? 0) - (this.presentation.drawHeightOffset ?? 0)))
    }

    /** Plant::mHighlighted: the shovel is over it, so all of its layers are lit; without it, as much as its flash. */
    highlight(on: boolean): void {
        if (on === this.highlighted) return
        this.highlighted = on
        this.glow()
    }

    private glow(): void {
        const gray = Math.min(255, this.flash * 3)
        const color = this.highlighted ? new Color(255, 255, 255, 196) : new Color(gray, gray, gray)
        for (const player of this.root.getComponentsInChildren(ReanimPlayer)) player.setExtraAdditiveDraw(this.highlighted || this.flash > 0, color)
    }

    /**
     * A plant a mower crushed (PlantSnapshot.mowered) is squashed with a zombie's LawnMoweredZombie, where the server
     * has it in the driver's clip, as a mowed zombie's body (ZombieView's MoweredDriver): frozen as it stood, without its
     * shadow, its node turns and scales by the locator's pose about the middle of its base as a zombie does about its
     * foot, tipping the way the mower ran, then flattens.
     */
    private squash(plant: PlantSnapshot): void {
        const { node } = this.context
        if (!this.frozen) {
            this.frozen = true
            for (const player of node.getComponentsInChildren(ReanimPlayer)) player.pause()
            if (this.shadow?.node.isValid) this.shadow.node.active = false
        }
        const clip = clipNamed(this.context.content.presentation.clips, 'pvz:mowered')
        const data = loadedReanim(clip.reanimId)!.data
        const locator = data.tracks.find(track => track.id === 'locator')
        const pose = locator && sampleReanimTrack(locator, plant.mowered!.time / data.fps)
        if (!pose) return
        const facing = plant.team === 'zombies' ? -1 : 1, tip = plant.mowered!.left ? -1 : 1
        const origin = boardToLayer(plant.x + (facing < 0 ? PLANT_WIDTH : 0), plant.y)
        const foot = boardToLayer(plant.x + MOWED_PLANT_FOOT.x, plant.y + MOWED_PLANT_FOOT.y)
        const linear = (degrees: number) => {
            const turn = degrees * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn)
            return (x: number, y: number) => ({ x: cos * pose.scaleX * x - sin * pose.scaleY * y, y: sin * pose.scaleX * x + cos * pose.scaleY * y })
        }
        // The locator moves the zombie's foot (MOWERED_ZOMBIE_FOOT); that carries over to the plant's, mirrored tipping left.
        const zombieFoot = linear(-pose.skewX)(MOWERED_ZOMBIE_FOOT.x, MOWERED_ZOMBIE_FOOT.y)
        const carry = { x: tip * (zombieFoot.x + pose.x - MOWERED_ZOMBIE_FOOT.x), y: zombieFoot.y - pose.y - MOWERED_ZOMBIE_FOOT.y }
        const body = linear(-tip * pose.skewX)(origin.x - foot.x, origin.y - foot.y)
        node.setPosition(foot.x + body.x + carry.x, foot.y + body.y + carry.y + this.rise(plant))
        node.angle = -tip * pose.skewX
        node.setScale(facing * pose.scaleX, pose.scaleY, 1)
    }

    /**
     * A particle effect of the plant's in board coordinates, at `order` (`renderOrder`), over everything on the board
     * (RENDER_LAYER_TOP) without one. `mirrored`: the effect turned round, for a plant facing left.
     */
    protected particle(effect: string, x: number, y: number, order = renderOrder('top'), tint?: Color, mirrored?: boolean): void {
        this.context.stage?.particle(effect, x, y, order, tint, mirrored)
    }

    /**
     * The plant itself on the board, by the server's snapshot: its layers, its color and its glow (`flash`). A view
     * adds what its plant does here.
     */
    protected onBoard(plant: PlantSnapshot, _world: WorldSnapshot): void {
        this.pose(plant)
        this.stretchWaking(plant)
        const body = this.body
        if (!body.loadedId) return
        const gray = Math.min(255, this.flash * 3)
        body.setExtraAdditiveDraw(this.flash > 0, new Color(gray, gray, gray, 255))
    }

    /**
     * Plant::UpdateReanim: waking (PlantSnapshot.waking), its layers stretch down and up on its base, 80 below its corner
     * (PvzpAnimateCurveFloat(70, 0, mWakeUpCounter, 1, 0.8, CURVE_EASE_SIN_WAVE) of its height).
     */
    private stretchWaking(plant: PlantSnapshot): void {
        if (plant.waking === undefined && !this.stretched) return
        const scale = plant.waking === undefined ? 1 : animateCurveFloat(PLANT_WAKE_TICKS, 0, plant.waking, 1, 0.8, 'ease-sin-wave')
        this.root.setScale(1, scale, 1)
        this.root.setPosition(0, -WAKE_BASE * (1 - scale))
        this.stretched = plant.waking !== undefined
    }

    /** The color the presentation draws the plant in (the explode-o-nut's red). */
    protected get tint(): Color | undefined {
        const tint = this.presentation.visual.tint
        return tint ? new Color(...tint) : undefined
    }

    /** The color the plant is drawn in under `shade` (a packet's gray, a preview's translucency): its tint, shaded. */
    tinted(shade: Color = Color.WHITE): Color {
        const tint = this.tint
        return tint ? new Color(Math.round(shade.r * tint.r / 255), Math.round(shade.g * tint.g / 255), Math.round(shade.b * tint.b / 255), shade.a)
            : shade.clone()
    }

    destroy(): void {
        this.shadow?.board?.remove()
    }

    /**
     * A plant put down: what its presentation sounds besides the board's planting (Board::DoPlantingEffects), as its fuse
     * is lit: not for one asleep (Plant::UpdateDoomShroom waits to play FOLEY_REVERSE_EXPLOSION until it is awake).
     */
    static readonly planted: StageEvent = (stage, event, world) => {
        if (world.plants.find(plant => plant.entityId === event.data.entityId)?.asleep) return
        void SoundSystem.playSounds(stage.content.presentation.plants[String(event.data.typeId)]?.plantedSounds)
    }

    /**
     * Plant::DoSpecial: the explosion of the plant's presentation, where it went off, with its sounds. The plant is gone
     * by then. One over every row (RENDER_LAYER_TOP) still has its row as an offset, so a lower row's covers a higher
     * row's; not the original, where such explosions tie and draw by their particle systems' slots.
     */
    static readonly exploded: StageEvent = (stage, event) => {
        stage.shake(3, -4, 'explosion')
        const presentation = typeof event.data.typeId === 'string' ? stage.content.presentation.plants[event.data.typeId] : undefined
        void SoundSystem.playSounds(presentation?.explosionSounds)
        const { x, y, row } = event.data, explosion = presentation?.explosion
        if (!explosion || typeof x !== 'number' || typeof y !== 'number' || typeof row !== 'number') return
        const order = renderOrder(explosion.layer, row, isAboveRows(explosion.layer) ? row : 0)
        // The server mirrors the blast's center for a plant facing left; the effect's own offset mirrors with it.
        stage.particle(explosion.effect, x + (event.data.team === 'zombies' ? -explosion.x : explosion.x), y, order)
    }

    /**
     * Awake in play, its waking over (the time turned to night: `/time`): what its presentation sounds as it is put
     * down awake, as it goes to work now (the doom-shroom's fuse, which Plant::UpdateDoomShroom sounds as it lights it
     * once awake).
     */
    static readonly awoke: StageEvent = (stage, event) => {
        void SoundSystem.playSounds(stage.content.presentation.plants[String(event.data.typeId)]?.plantedSounds)
    }

    /** Chilled by a hostile snow pea, as a zombie's first chill sounds (FOLEY_FROZEN). */
    static readonly chilled: StageEvent = () => { void SoundSystem.play(SoundEffect.Frozen, { foley: true }) }

    /**
     * It goes under water (drowning.ts), with the splash of a zombie going in (splashUnder); one dragged under (by a
     * tangle kelp) is heard as a zombie dragged under is (Plant::UpdateTanglekelp's PoolSplash(false)).
     */
    static readonly drowned: StageEvent = (stage, event) => {
        const { x, y, row, entityId, typeId, dragged } = event.data
        if (typeof x !== 'number' || typeof y !== 'number' || typeof row !== 'number' || typeof entityId !== 'number' || typeof typeId !== 'string') return
        PlantView.splashUnder(stage, { typeId, x, y, row }, entityId, dragged === true ? SoundEffect.PlantWater : SoundEffect.ZombieSplash)
    }

    /** A plant gone under water: the splash of a zombie going in there, about its middle, heard as `sound`. A zombie stands 30 higher in its row. */
    private static splashUnder(stage: Parameters<StageEvent>[0], plant: { typeId: string, x: number, y: number, row: number }, entityId: number, sound: SoundEffect): void {
        waterSplash(stage, POOL_SPLASH, sound, plant.x + PLANT_WIDTH / 2, plant.y - 30, stage.plantOrder(plant) + 1, entityId)
    }

    /** Taken by a mower in water, in a zombie's puff about its own middle: a zombie's is 60 right of it, and it stands 30 higher. */
    static readonly puffed: StageEvent = (stage, event) => {
        const { x, y, row, plantId, typeId } = event.data
        if (typeof x !== 'number' || typeof y !== 'number' || typeof row !== 'number' || typeof plantId !== 'number' || typeof typeId !== 'string') return
        mowerPuff(stage, x + PLANT_WIDTH / 2 - 60, y - 30, stage.plantOrder({ typeId, row, x }), plantId)
    }

    /**
     * Plant::Squish: crushed by what came down on it or drove over it (FOLEY_SQUISH), it lies there flat a while
     * (BoardSquished). Not in the original, which crushes nothing in water: there it goes as one a tangle kelp drags
     * under (drowned), and is not left.
     */
    static readonly squished: StageEvent = (stage, event) => {
        const { plantId, typeId, x, y, row, team, water } = event.data
        if (typeof plantId !== 'number' || typeof typeId !== 'string' || typeof x !== 'number' || typeof y !== 'number' || typeof row !== 'number') return
        if (water) {
            PlantView.splashUnder(stage, { typeId, x, y, row }, plantId, SoundEffect.PlantWater)
            return
        }
        void SoundSystem.play(SoundEffect.Chomp, { foley: true })
        stage.squished.add({ typeId, x, y, row, ...(team === 'zombies' ? { team } : {}) })
    }

    /** Crushed by a mower, as a zombie is (FOLEY_SPLAT). */
    static readonly mowered: StageEvent = () => { void SoundSystem.play(SoundEffect.Splat, { foley: true }) }
}
