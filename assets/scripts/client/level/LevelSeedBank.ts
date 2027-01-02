import { Color, Node } from 'cc'
import { uiNode } from '@/client/view/uiNode'
import { SeedPacketView } from '@/client/hud/SeedPacketView'
import { SEED_PACKET_WIDTH } from '@/client/hud/SeedPacketRenderer'
import { packetSubject } from '@/client/plants/definitions'
import { UIButton } from '@/client/ui/UIButton'
import type { UIFont } from '@/client/ui/UIAssets'
import type { UITooltip } from '@/client/ui/UITooltip'
import type { UILabel, UILabelOptions } from '@/client/ui/UILabel'
import { TICKS_PER_SECOND } from '@/shared/content/animation'
import { ParticlePlayer } from '@/client/particle/ParticlePlayer'
import { levelStandsStill, type GameCommand, type SeedPacketSnapshot, type ServerEvent, type WorldSnapshot } from '@/shared/protocol'
import type { LevelHudOptions } from './LevelHudPresenter'
import { GameDebugSettings } from '@/platform/debug/GameDebugSettings'
import { seedPacketX } from './LevelGeometry'

interface Packet {
    conveyorId?: number
    seedId?: string
    /** Its new seed's picture is still loading: the packet waits hidden rather than show a frame without it. */
    drawing?: boolean
    /** Whether the bank shows it, once drawn. */
    shown?: boolean
    view: SeedPacketView
    tooltip: UITooltip
    hotkey?: UILabel
    /** `/cooldowntime`: the seconds its recharge has left. */
    cooldownTime?: UILabel
    button?: UIButton
}

type PacketLabelLook = Omit<UILabelOptions, 'text'> & { font: UIFont }

/** A packet's number key, in its top left. */
const HOTKEY_LABEL: PacketLabelLook = { font: 'hotkey', fontSize: 16, color: new Color(213, 159, 43), x: 1, y: -10 }
/** The seconds a packet's recharge has left, in DwarvenTodcraft15 across the middle of the packet, its baseline 40 down. */
const COOLDOWN_LABEL: PacketLabelLook = { font: 'body', color: Color.WHITE, align: 'center', baseline: true, pixelAlign: true, x: SEED_PACKET_WIDTH / 2, y: 40 }

/** Ticks of recharge left as seconds to a tenth, rounded up: 0.1 its last tick, never 0.0. */
const cooldownSeconds = (ticks: number): string => (Math.ceil(ticks * 10 / TICKS_PER_SECOND) / 10).toFixed(1)

export interface LevelSeedPacket extends SeedPacketSnapshot {
    command: GameCommand
    x?: number
}

export class LevelSeedBank {
    readonly packets: Packet[]
    /** Every packet's picture, over every packet's background (SeedPacketViewArgs.iconLayer), and their hotkeys over that. */
    private readonly iconLayer: Node
    private readonly labelLayer: Node
    private buttons?: UIButton[]
    private slots: number

    constructor(private readonly options: LevelHudOptions) {
        const seeds = options.level.conveyor
            ? Array<string | undefined>(options.level.conveyor.capacity).fill(undefined)
            : options.seedChooser
              // Like SeedBank::mSeedPackets[SEEDBANK_MAX] (seedBank.maxSlots), a chosen bank has every packet up front;
              // a seed-slot upgrade only reveals more of them, and packets without a server slot stay hidden.
              ? Array.from({ length: options.content.definitions.seedBank.maxSlots }, (_, index) => options.seedChooser!.availableSeeds[index])
              : options.initialSeeds
        this.iconLayer = uiNode({ name: 'SeedPacketIcons', parent: options.seedPacketSlot, layer: options.rootLayer }).node
        this.labelLayer = uiNode({ name: 'SeedPacketLabels', parent: options.seedPacketSlot, layer: options.rootLayer }).node
        this.packets = seeds.map((seedId, index) => this.createPacket(seedId, index))
        this.slots = options.seedChooser?.slots ?? seeds.length
        this.layout()
    }

    /** A seed-slot upgrade bought in the intro (SeedBank::UpdateWidth): the packets are packed by Board::GetSeedPacketPositionX. */
    setSlots(slots: number): void {
        if (this.options.level.conveyor || slots <= this.slots) return
        this.slots = Math.min(slots, this.packets.length)
        this.layout()
    }

    private layout(): void {
        if (this.options.level.conveyor) return
        // The packet slot sits at the first packet's position (85).
        for (const [index, packet] of this.packets.entries()) packet.view.node.setPosition(seedPacketX(index, this.slots) - seedPacketX(0, 1), 0)
    }

    /**
     * What a seed's packet draws and its tooltip's name key. A zombie seed's packet draws its zombie (SEED_ZOMBIE_*, seed
     * type -1), named as the almanac names it.
     */
    private createPacket(seedId: string | undefined, index: number): Packet {
        const options = this.options
        const seed = seedId === undefined ? undefined : options.content.definitions.seeds[seedId]
        const look = seed && packetSubject(options.content.presentation, seed)
        const view = new SeedPacketView({
            definitions: options.content.presentation,
            name: `SeedPacket-${index}`,
            parent: options.seedPacketSlot,
            layer: options.rootLayer,
            x: index * 59,
            y: 0,
            plant: look?.plant,
            zombie: look?.zombie,
            gridItem: look?.gridItem,
            upgrade: look?.upgrade,
            iconLayer: this.iconLayer,
            labelLayer: this.labelLayer,
            cost: seed?.sunCost,
            drawCost: !options.level.conveyor,
            costFont: options.packetCostFont,
        })
        // SeedBank::Draw goes left to right: each packet goes in after the ones before it, all of them under the layers of
        // pictures and labels over every packet, whose pictures follow the same order.
        view.node.setSiblingIndex(this.iconLayer.getSiblingIndex())
        if (seedId === undefined || options.seedChooser) view.node.active = false
        const tooltip = options.ui.tooltip(view.node, {
            text: look ? options.ui.text(look.nameKey) : '',
            gap: 0,
            surface: options.level.conveyor ? options.tooltipSurface : undefined,
        })
        return { seedId, view, tooltip }
    }

    bind(select: (index: number) => void): UIButton[] {
        this.buttons = this.packets.map((packet) => {
            const button = (packet.button ??= packet.view.node.addComponent(UIButton))
            button.rightClickTriggers = false
            button.touchSlide = false
            button.clickOnPress = true
            button.onClick = () => select(this.packets.indexOf(packet))
            button.onHoverChange = (hovering) =>
                hovering ? packet.tooltip.show() : packet.tooltip.hide()
            button.interactable = false
            return button
        })
        return this.buttons
    }

    packetAt(snapshot: WorldSnapshot, index: number): LevelSeedPacket | undefined {
        if (this.options.level.conveyor) {
            const packet = snapshot.conveyorPackets[index]
            return (
                packet && {
                    ...packet,
                    ready: !packet.selected,
                    cooldownRemaining: 0,
                    cooldownTotal: 0,
                    command: { type: 'selectConveyorPacket', packetId: packet.id },
                }
            )
        }
        const packet = snapshot.seedPackets[index]
        return packet && { ...packet, command: { type: 'selectSeed', seedId: packet.seedId, slot: index } }
    }

    attachConveyor(parent: Node): void {
        for (const packet of this.packets) {
            packet.view.node.setParent(parent)
            packet.view.node.setSiblingIndex(0)
        }
        // The pictures and hotkeys stay over the packets on the belt.
        for (const layer of [this.iconLayer, this.labelLayer]) {
            layer.setParent(parent, true)
            layer.setSiblingIndex(parent.children.length - 1)
        }
    }

    sync(
        snapshot: WorldSnapshot,
        events: ServerEvent[],
        introComplete: boolean,
        tutorialColor: Color | null,
        effects = true,
    ): void {
        if (this.options.level.conveyor) this.syncConveyorOrder(snapshot)
        for (const [index, entry] of this.packets.entries()) {
            const packet = this.packetAt(snapshot, index)
            // A belt packet takes its place before it shows: its picture, in its own layer, follows it from the moment it
            // shows, so a packet shown first would draw its picture for a frame where it last stood (a bank slot).
            if (packet?.x !== undefined) {
                const layout = this.options.content.presentation.conveyor
                entry.view.node.setPosition(layout.packetX + packet.x, -layout.packetY)
            }
            if (packet && entry.seedId !== packet.seedId) {
                const seed = this.options.content.definitions.seeds[packet.seedId]
                const look = packetSubject(this.options.content.presentation, seed)
                entry.seedId = packet.seedId
                // The new seed's drawing clears the packet's labels.
                entry.hotkey = entry.cooldownTime = undefined
                entry.tooltip.hide()
                entry.view.setSeed(look.plant, seed.sunCost, look.zombie, look.gridItem, look.upgrade)
                entry.tooltip.text = this.options.ui.text(look.nameKey)
                // The picture loads after this frame is drawn: a belt packet would come in empty for a frame first.
                const seedId = packet.seedId
                entry.drawing = true
                // Shown once drawn, not at the next sync: a paused level (a loaded save waiting on its dialog) has none.
                void entry.view.ready.then(() => {
                    if (entry.seedId !== seedId || !entry.view.node.isValid) return
                    entry.drawing = false
                    entry.view.node.active = entry.shown === true
                })
            }
            entry.shown = !!packet && !snapshot.seedChooser?.choosing
            entry.view.node.active = entry.shown && !entry.drawing
            if (!packet) {
                if (entry.button) entry.button.interactable = false
                entry.tooltip.hide()
                continue
            }
            // A packet of the other side from its seed's own draws what it puts down facing the other way.
            entry.view.setMirrored(packet.team !== undefined)
            const available = packet.ready && !packet.availability.reason
            // SeedPacket::Draw: gray short of sun, and an upgrade's with no plant it upgrades on the lawn (PlantingRequirementsMet).
            const canAfford = packet.availability.reason !== 'not-enough-sun' && packet.availability.reason !== 'needs-upgrade'
            entry.tooltip.warning = packet.availability.warningKey
                ? this.options.ui.text(packet.availability.warningKey)
                : ''
            if (entry.button) {
                entry.button.changeCursor = available && snapshot.cursor.mode === 'none'
                entry.button.interactable =
                    introComplete &&
                    snapshot.phase === 'gameplay' &&
                    snapshot.result === 'playing' &&
                    !levelStandsStill(snapshot)
            }
            entry.view.sync({
                gameStarted: introComplete,
                active: packet.ready && packet.availability.reason !== 'seed-not-available',
                selected: packet.selected,
                cooldownRemaining: packet.cooldownRemaining,
                cooldownTotal: packet.cooldownTotal,
                canAfford,
                tutorialColor:
                    available &&
                    (!this.options.presentation.guideSeed ||
                        this.options.presentation.guideSeed === entry.seedId)
                        ? tutorialColor
                        : null,
                mobile: GameDebugSettings.isMobileMode(),
                conveyor: !!this.options.level.conveyor,
            })
            entry.hotkey = this.packetLabel(entry, entry.hotkey, HOTKEY_LABEL,
                GameDebugSettings.hotkeysEnabled && index < 10 ? String((index + 1) % 10) : undefined)
            // Only while its dark shows: not in the intro, when an initial recharge is not drawn yet.
            entry.cooldownTime = this.packetLabel(entry, entry.cooldownTime, COOLDOWN_LABEL,
                GameDebugSettings.cooldownTimeVisible && introComplete && packet.cooldownRemaining > 0
                    ? cooldownSeconds(packet.cooldownRemaining) : undefined)
            // The server decides when a packet is ready (FlashIfReady); a debug-cleared recharge does not flash.
            // Duplicate seeds recharge separately, so the event names the slot.
            const flashRequested = events.some(
                (event) => event.type === 'seedPacketFlashRequested' && event.data.slot === index,
            )
            if (effects && available && flashRequested) this.flash(entry.view.node)
        }
    }

    /**
     * A label on the packet, over every packet's picture (SeedPacketView.labels): made the first time it shows, hidden
     * while there is no `text`.
     */
    private packetLabel(entry: Packet, label: UILabel | undefined, look: PacketLabelLook, text: string | undefined): UILabel | undefined {
        if (text === undefined) {
            if (label) label.node.active = false
            return label
        }
        label ??= this.options.ui.label(entry.view.labels, { ...look, text })
        label.node.active = true
        // Set again, a label is laid out again.
        if (label.text !== text) label.text = text
        return label
    }

    private syncConveyorOrder(snapshot: WorldSnapshot): void {
        // A consumed packet frees its view; surviving packets keep their loaded artwork and buttons.
        const ids = new Set(snapshot.conveyorPackets.map(packet => packet.id))
        const byId = new Map(this.packets.map(entry => [entry.conveyorId, entry]))
        const free = this.packets.filter(entry => entry.conveyorId === undefined || !ids.has(entry.conveyorId))
        const ordered = snapshot.conveyorPackets.map(packet => {
            const entry = byId.get(packet.id) ?? free.shift()!
            entry.conveyorId = packet.id
            return entry
        })
        for (const entry of free) entry.conveyorId = undefined
        ordered.push(...free)
        if (ordered.every((entry, index) => entry === this.packets[index])) return
        this.packets.splice(0, this.packets.length, ...ordered)
        this.buttons?.splice(0, this.buttons.length, ...ordered.map(entry => entry.button!))
        for (const entry of ordered) entry.view.node.setSiblingIndex(0)
    }

    private flash(parent: Node): void {
        const effect = this.options.content.presentation.seedPackets.flash
        ParticlePlayer.spawn({ parent, id: effect.id, x: 0, y: 0, z: 16, seed: 0 })
    }
}
