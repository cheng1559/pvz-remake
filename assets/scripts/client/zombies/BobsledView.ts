import { Color, type Graphics, Mask, type Node, Sprite, type SpriteFrame, Vec3 } from 'cc'
import type { StageEvent } from '@/client/level/LevelStage'
import { modResources } from '@/client/content/ModResources'
import { getAdditiveSpriteMaterial } from '@/client/reanim/ReanimPlayer'
import type { ReanimPlayer } from '@/client/reanim/ReanimPlayer'
import { uiNode } from '@/client/view/uiNode'
import { foamPlayer, seekFoam } from '@/client/view/waterFoam'
import { BOBSLED_CLIPS, damageIndex, type Rect, ZOMBIE_BODY_LAYER, type ZombieBobsled } from '@/shared/content/gameplay'
import { lifted, type ZombieSink } from '@/shared/content/hitRects'
import type { ZombiePresentationDefinition } from '@/shared/content/presentation'
import { mirrorX, ZOMBIE_WIDTH } from '@/shared/content/teams'
import { bobsledAltitude } from '@/shared/content/zombieAnimation'
import { BOBSLED_PHASES, type BobsledPhase } from '@/shared/content/zombieStates'
import type { WorldSnapshot, ZombieSnapshot } from '@/shared/protocol/index'
import { finite, nonNegativeInteger, oneOf, positiveInteger } from '@/shared/validate'
import { type ShownZombie, ZombieView } from './ZombieView'
import { ZOMBIE_REANIM_OFFSET } from './zombieParts'

/** One of a team as its snapshot has it (Bobsled.snapshotOwn): its place, its phase, a rider's leader, a crash's speed. */
interface TeamPlace { place: number, phase: BobsledPhase, leader?: number, speed?: number }

/** Where a picture of the sled goes against the body of the one drawing it: under it, over it, or not drawn by it. */
type SledDraw = 'before' | 'after' | undefined

/**
 * A picture of the sled in a member's node: its image, and its hit flash over it (drawn again, added, in gray), in a
 * mask that cuts them off at the water's line, drawn by its `graphics`.
 */
interface SledPicture { node: Node, mask: Mask, graphics: Graphics, sprite: Sprite, flash: Sprite }

/** Zombie::DrawBobsledReanim: how far into its jump the sled goes from under the riders to round them. */
const BOARDED = 0.5

/**
 * A bobsled zombie (Bobsled; ZombiePresentationDefinition.sled). With its team it sits as high as it rides
 * (bobsledAltitude: its body, its shadow, its rects), its body does not flash, and the sled is drawn by one of the team
 * or another, among their bodies as Zombie::DrawBobsledReanim has it, flashing as its leader is hit: in a member's node,
 * from the leader's place; its wreck is a particle of its own (crashed). Off the board, posed on its jump (a packet's
 * picture, in hand, over a cell), the team rides its sled, the rest drawn by riders of its own.
 */
export class BobsledView extends ZombieView {
    /** The sled's inside and front, in its node (initialize); the front's pictures by damage. */
    private sled?: { back: SledPicture, front: SledPicture, fronts: SpriteFrame[] }
    /** Off the board, the team's riders, by place. */
    private readonly riders = new Map<number, ZombieView>()
    /** The sled's foam in water, made the first time it shows (syncSledFoam). */
    private sledFoam?: ReanimPlayer
    /** How the sled's pictures last went against the body (arrange). */
    private arranged?: string

    private get bobsled(): ZombieBobsled {
        return this.context.content.definitions.zombies[this.typeId].bobsled!
    }

    private get look(): ZombiePresentationDefinition['sled'] {
        return this.presentation.sled
    }

    async initialize(): Promise<void> {
        await super.initialize()
        const look = this.look
        if (!look) return
        const [back, ...fronts] = await Promise.all([look.back, ...look.front].map(id => modResources.sprite(id)))
        if (!this.context.node.isValid) return
        this.sled = { back: this.picture('SledBack', back), front: this.picture('SledFront', fronts[0]), fronts }
        // Only its leader calls the riders: each rider is a team's member of its own (its `own` place) and would call more.
        if (!this.context.stage && this.team(this.context.zombie)?.place === 0) await this.callRiders()
    }

    /**
     * A picture of the sled in its node, hidden until it is drawn, from its top left: whole, or cut off at the water's
     * line by its mask, its image trimmed, where it lies in it (show).
     */
    private picture(name: string, frame: SpriteFrame): SledPicture {
        const { node, mask, graphics } = uiNode({ name, parent: this.context.node, anchor: { x: 0, y: 1 }, active: false, mask: Mask.Type.GRAPHICS_RECT, graphics: true })
        const make = (name: string) => uiNode({ name, parent: node, anchor: { x: 0, y: 1 }, sprite: { frame, sizeMode: Sprite.SizeMode.TRIMMED, trim: true } }).sprite!
        const picture = { node, mask: mask!, graphics: graphics!, sprite: make('Image'), flash: make('Flash') }
        picture.flash.customMaterial = getAdditiveSpriteMaterial()
        picture.flash.node.active = false
        this.show(picture, frame, Infinity)
        return picture
    }

    /**
     * `frame` in a picture, its trimmed image where it lies in it, shown down to `line` from its top: its mask cuts in
     * only then. (A sprite filled part way takes its UVs by the texture's pixels, not by a Mod's density, as HD's.)
     */
    private show(picture: SledPicture, frame: SpriteFrame, line: number): void {
        const { rect, originalSize, offset } = frame
        const left = (originalSize.width - rect.width) / 2 + offset.x, top = (originalSize.height - rect.height) / 2 - offset.y
        for (const sprite of [picture.sprite, picture.flash]) {
            if (sprite.spriteFrame !== frame) sprite.spriteFrame = frame
            sprite.node.setPosition(left, -top)
        }
        // Its graphics go off with it: a Mask off before its node first shows still turns them on as a mask's (Mask.onLoad),
        // and, drawing nothing, they would end the clip of a window round it for all drawn after them (Batcher2D.walk).
        picture.mask.enabled = picture.graphics.enabled = line < originalSize.height
        if (picture.mask.enabled) uiNode({ node: picture.node, size: { width: originalSize.width, height: Math.max(0, line) } })
    }

    /**
     * It with its team (Bobsled.snapshotOwn); none on its own. Off the board, posed on its jump, it leads its team
     * riding the sled, its riders theirs.
     */
    private team(zombie: ShownZombie): TeamPlace | undefined {
        const place = this.own(zombie, 'place', nonNegativeInteger), phase = this.own(zombie, 'phase', (value, name) => oneOf(value, BOBSLED_PHASES, name))
        if (place !== undefined && phase !== undefined) {
            return {
                place, phase, leader: this.own(zombie, 'leader', positiveInteger), speed: this.own(zombie, 'speed', finite),
            }
        }
        return !this.context.stage && zombie.animations[ZOMBIE_BODY_LAYER]?.clip === BOBSLED_CLIPS.jump ? { place: 0, phase: 'board' } : undefined
    }

    /** How far its body is through its clip. */
    private through(zombie: ShownZombie): number {
        const body = zombie.animations[ZOMBIE_BODY_LAYER], clip = body && this.animation.clips[body.clip]
        return clip ? Math.min(1, body.time / clip.frames) : 0
    }

    /** Zombie::GetDrawPos' mAltitude with its team (bobsledAltitude): how much higher it sits; none on its own. */
    private altitude(zombie: ShownZombie, team = this.team(zombie)): number {
        return team ? bobsledAltitude(this.bobsled, team.place, team.phase, this.through(zombie)) : 0
    }

    /** On the ground it is drawn as much higher whole (its mBodyY); in water its body alone is, by its sink (drawnSink). */
    private lift(zombie: ShownZombie, team = this.team(zombie)): number {
        return zombie.sunk === undefined ? this.altitude(zombie, team) : 0
    }

    protected pose(zombie: ShownZombie, board = true): void {
        super.pose(zombie, board)
        const lift = this.lift(zombie)
        if (this.root.position.y !== lift) this.root.setPosition(0, lift)
    }

    /** With its team its shadow goes up and down with it (DrawShadow's mBodyY); the sled is drawn as the team has it. */
    protected onBoard(zombie: ZombieSnapshot, world: WorldSnapshot): void {
        super.onBoard(zombie, world)
        const team = this.team(zombie)
        if (this.shadow && team) this.shadow.y += this.lift(zombie, team)
        this.syncSled(zombie, team, world)
    }

    /** Zombie::HasShadow: none as it jumps on and rides (PHASE_BOBSLED_BOARDING), on the board and off it. */
    protected hasShadow(zombie: ShownZombie): boolean {
        return super.hasShadow(zombie) && this.team(zombie)?.phase !== 'board'
    }

    /**
     * Zombie::DrawBobsledReanim: who of the team draws the sled's inside and its front, and against their bodies. Pushed or
     * burned, and in the air over its jump, the second rider draws both under itself; once on, the leader the front over
     * itself and the last rider the inside under itself. Crashed, none: its wreck is a particle of its own (crashed).
     */
    private sledDraw(zombie: ShownZombie, { place, phase }: TeamPlace): { back: SledDraw, front: SledDraw } {
        const under = { back: place === 2 ? 'before' : undefined, front: place === 2 ? 'before' : undefined } as const
        if (phase === 'crash') return { back: undefined, front: undefined }
        if (zombie.state === 'burned' || phase === 'push') return under
        if (this.through(zombie) < BOARDED) return under
        return { back: place === 3 ? 'before' : undefined, front: place === 0 ? 'after' : undefined }
    }

    /**
     * The sled's pictures as the team has it (sledDraw), from where the leader stands, turned round with one facing right:
     * as its leader's helm shows its damage, black once burned, flashing as its leader does. In water it goes down with
     * the team, is cut off at the water's line (waterLine) and has foam of its own (syncSledFoam).
     */
    private syncSled(zombie: ZombieSnapshot, team: TeamPlace | undefined, world: WorldSnapshot): void {
        const sled = this.sled, look = this.look, stage = this.context.stage
        if (!sled || !look || !stage) return
        const draw = team ? this.sledDraw(zombie, team) : { back: undefined, front: undefined }
        const leader = team && (team.place === 0 ? zombie : world.zombies.find(other => other.entityId === team.leader))
        if (!team || !leader || !draw.back && !draw.front) {
            sled.back.node.active = sled.front.node.active = false
            if (this.sledFoam) this.sledFoam.node.active = false
            return
        }
        const { x, y } = look, helm = this.context.content.definitions.zombies[this.typeId].helm
        const damage = helm ? damageIndex(leader.helmHealth, helm.health) : 0
        const mirrored = zombie.team === 'plants', sunk = zombie.sunk ?? 0
        const line = zombie.sunk === undefined ? Infinity : this.waterLine(zombie.sunk)
        const flash = zombie.state === 'burned' ? 0 : stage.flashes.zombie(leader.entityId, world.gameplayTick).body
        const color = zombie.state === 'burned' ? new Color(0, 0, 0, 255) : new Color(255, 255, 255, 255)
        const show = (picture: SledPicture, where: SledDraw, frame: SpriteFrame) => {
            picture.node.active = !!where
            if (!picture.node.active) return
            this.show(picture, frame, line - y - sunk)
            picture.node.setPosition(leader.x + mirrorX(x, ZOMBIE_WIDTH, mirrored) - zombie.x, -(y + sunk))
            picture.node.setScale(mirrored ? -1 : 1, 1, 1)
            picture.sprite.color = color
            const gray = Math.min(255, flash * 10)
            picture.flash.node.active = flash > 0
            if (flash > 0) picture.flash.color = new Color(gray, gray, gray, 255)
        }
        show(sled.back, draw.back, sled.back.sprite.spriteFrame!)
        show(sled.front, draw.front, sled.fronts[damage])
        this.syncSledFoam(zombie, team, !!draw.front, mirrored, world.gameplayTick, leader.entityId)
        this.arrange(draw.back, draw.front)
    }

    /**
     * Not in the original, whose bobsleds never meet water: in it, the sled has the plain swimmer's foam of its own, as a
     * shield has (ZombieView.syncFoam's), drawn over its front by who draws that: `sled.water.foamWidth` times as wide,
     * its middle under the sled's, at the water's line as a body's is, while the team is all the way in with it.
     */
    private syncSledFoam(zombie: ZombieSnapshot, team: TeamPlace, front: boolean, mirrored: boolean, tick: number, leader: number): void {
        const shown = front && (team.phase === 'push' || team.phase === 'board') && this.afloat(zombie)
        if (!shown) {
            if (this.sledFoam) this.sledFoam.node.active = false
            return
        }
        if (!this.sledFoam) {
            this.sledFoam = foamPlayer(this.context.node, this.context.content)
            this.arranged = undefined
        }
        const foam = this.sledFoam, wide = this.look!.water.foamWidth, picture = this.sled!.front.node
        foam.node.active = true
        foam.node.setScale(mirrored ? -wide : wide, 1, 1)
        foam.node.setPosition(0, ZOMBIE_REANIM_OFFSET.y - zombie.sunk!)
        const middle = seekFoam(foam, tick, leader) && foam.getTrackWorldPosition(foam.trackIds[0])
        if (!middle) return
        const { width } = this.sled!.front.sprite.spriteFrame!.originalSize
        const under = picture.position.x + (mirrored ? -width : width) / 2
        foam.node.setPosition(under - this.context.node.inverseTransformPoint(new Vec3(), middle).x, foam.node.position.y)
    }

    /** The sled's pictures under its body or over it, the inside under the front and its foam over it (sledDraw). */
    private arrange(back: SledDraw, front: SledDraw): void {
        const key = `${back}${front}`
        if (!this.sled || key === this.arranged) return
        this.arranged = key
        const parent = this.context.node
        for (const [node, where] of [[this.sled.back.node, back], [this.sled.front.node, front], [this.sledFoam?.node, front]] as const) {
            node?.setSiblingIndex(where === 'before' ? this.root.getSiblingIndex() : parent.children.length - 1)
        }
    }

    /**
     * Off the board, its team riding the sled behind it (Bobsled.putDown's), each a view of its own at its place: the last
     * rider under the first two, and the sled's inside under them all and its front over the leader, as on the board.
     */
    private async callRiders(): Promise<void> {
        const { content, zombie, draw } = this.context, places = this.bobsled.places.length
        for (const place of [places - 1, ...Array.from({ length: places - 2 }, (_, index) => index + 1)]) {
            const node = uiNode({ name: `Rider${place}`, parent: this.context.node }).node
            node.setSiblingIndex(this.root.getSiblingIndex())
            const rider = await content.views.zombies.create({ node, content, zombie: { ...zombie, own: { place, phase: 'board' } }, draw })
            if (!this.context.node.isValid) { rider.destroy(); return }
            this.riders.set(place, rider)
        }
        const sled = this.sled!
        sled.back.node.setSiblingIndex(0)
        sled.front.node.setSiblingIndex(this.context.node.children.length - 1)
        sled.back.node.active = sled.front.node.active = true
        this.placeTeam(zombie.team === 'plants')
    }

    /**
     * Off the board, its riders `spacing` further back each and the sled from where it stands, as on the board; drawn
     * from its Reanim's origin (ZombieDraw.position), all of them with its body.
     */
    private placeTeam(mirrored: boolean): void {
        const look = this.look, sled = this.sled
        if (!look || !sled) return
        const { spacing } = this.bobsled
        for (const [place, rider] of this.riders) {
            rider.turn(mirrored)
            this.context.node.getChildByName(`Rider${place}`)?.setPosition(place * spacing * (mirrored ? -1 : 1), 0)
        }
        const clip = this.clip(this.context.zombie.animations[ZOMBIE_BODY_LAYER].clip), at = this.context.draw?.position ?? clip
        for (const picture of [sled.back, sled.front]) {
            picture.node.setPosition(mirrorX(look.x, ZOMBIE_WIDTH, mirrored) + (at.x ?? 0) - (clip.x ?? 0), -look.y + (at.y ?? 0) - (clip.y ?? 0))
            picture.node.setScale(mirrored ? -1 : 1, 1, 1)
        }
    }

    turn(mirrored: boolean): void {
        super.turn(mirrored)
        this.placeTeam(mirrored)
    }

    get players(): ReanimPlayer[] {
        return [...super.players, ...[...this.riders.values()].flatMap(rider => rider.players)]
    }

    /** Its riders and the sled take the color with it. */
    paint(color: Color): void {
        super.paint(color)
        if (this.sled) for (const picture of [this.sled.back, this.sled.front]) picture.sprite.color = color
    }

    destroy(): void {
        super.destroy()
        for (const rider of this.riders.values()) rider.destroy()
    }

    /** Zombie::mZombieRect (Bobsled.bodyRect): the leader's is the sled's until it crashes. */
    protected bodyRect(zombie: ZombieSnapshot): Rect {
        const team = this.team(zombie)
        return team?.place === 0 && team.phase !== 'crash' ? this.bobsled.sled.body : super.bodyRect(zombie)
    }

    /** Its rects sit as high as it rides (Bobsled.sink, lifted), in water too. */
    protected sinkOf(zombie: ShownZombie): ZombieSink | undefined {
        return lifted(super.sinkOf(zombie), this.altitude(zombie))
    }

    /** On the ground its body is drawn as high by `pose`, not cut off. */
    protected drawnSink(zombie: ShownZombie): ZombieSink | undefined {
        return zombie.sunk === undefined ? super.sinkOf(zombie) : this.sinkOf(zombie)
    }

    /** Zombie::DrawReanim: with its team its body does not flash (IsBobsledTeamWithSled); the sled does as the leader is hit. */
    protected bodyFlashes(zombie: ShownZombie): boolean {
        return !this.team(zombie)
    }

    /** ZombieInitialize's order of a team by place (`sled.renderOffsets`), which each keeps once let go. */
    drawnOffset(zombie: ZombieSnapshot): number | undefined {
        const place = this.own(zombie, 'place', nonNegativeInteger)
        return place === undefined ? undefined : this.look?.renderOffsets[place]
    }

    /** With its sled none of the team has foam of its own: the sled has (syncSledFoam). */
    protected foamShift(zombie: ZombieSnapshot): number | undefined {
        const team = this.team(zombie)
        return team && (team.phase === 'push' || team.phase === 'board') ? undefined : super.foamShift(zombie)
    }

    /** With its team it goes at the team's speed (Bobsled.glide). */
    protected glided(ticks: number): number | undefined {
        const zombie = this.latestZombie, team = zombie && this.team(zombie)
        return team ? ticks * (team.speed ?? this.bobsled.speed) : undefined
    }

    /**
     * Differs from the original, whose leader draws it as it crashes (DrawBobsledReanim's PHASE_BOBSLED_CRASHING): the sled's
     * wreck as a particle of its own (`sled.wreck`), from where the sled was, turned with it, at its leader's order as
     * that drew it (a particle goes over the entities of its order: over the team, under the row's other zombies), which
     * goes on whatever becomes of the team.
     */
    static readonly crashed: StageEvent = (stage, event, world) => {
        const leader = world.zombies.find(zombie => zombie.entityId === event.data.entityId)
        const sled = leader && stage.content.presentation.zombies[leader.typeId]?.sled
        if (!leader || !sled) return
        const { wreck } = sled, mirrored = leader.team === 'plants'
        stage.particle(wreck.effect, leader.x + mirrorX(wreck.x, ZOMBIE_WIDTH, mirrored), leader.y + wreck.y + (leader.sunk ?? 0),
            stage.zombieOrder(leader.row, leader.typeId, sled.renderOffsets[0]), undefined, mirrored)
    }
}
