import { Color, type Graphics, type Node } from 'cc'
import type { BitmapFontAssets } from '@/client/font/BitmapFontAssets'
import type { UI } from '@/client/ui/UI'
import type { UILabel } from '@/client/ui/UILabel'
import { uiNode } from '@/client/view/uiNode'
import { GameDebugSettings } from '@/platform/debug/GameDebugSettings'
import type { GameplayDefinitions } from '@/shared/content/gameplay'
import { plantLayer, type PlantLayer } from '@/shared/content/planting'
import { DEBUG_OVERLAY_ORDER } from '@/shared/content/renderOrder'
import type { WorldSnapshot } from '@/shared/protocol/index'
import { PlantView } from '@/client/plants/PlantView'
import { ZombieView } from '@/client/zombies/ZombieView'
import type { LevelEntityRenderer } from './LevelEntityRenderer'
import { overlayPixels } from './LevelGeometry'

const BAR_WIDTH = 40
const BAR_HEIGHT = 3
const BAR_GAP = 1
const BORDER = 1
const FRAME = new Color(0, 0, 0, 255)
const EMPTY = new Color(0, 0, 0, 160)
const PLANT = new Color(60, 220, 60, 255)
const ZOMBIE = new Color(230, 50, 50, 255)
const HELM = new Color(240, 200, 40, 255)
const SHIELD = new Color(80, 160, 255, 255)
/** How tall the slot's digits are. */
const DIGIT_HEIGHT = 7
/** How much lower the bar of a plant of each layer is: a lily pad's under its plant's, their slots a pixel clear. */
const LAYER_BAR_DOWN: Record<PlantLayer, number> = { normal: 0, under: 8 }

type Part = { health: number, color: Color }

/**
 * On each plant and zombie on the lawn, over the lawn's particles (DEBUG_OVERLAY_ORDER): with `/hp` a bar of its health, as
 * wide for any in a black frame, centred under where it stands (PlantView.footing, ZombieView.footing), and with `/id` its
 * slot of its list (EntityList) right of where that bar is. A zombie's bar is its body's health, then its helm's, then its
 * shield's, out of all three at their full: the armor, which goes first, empties it from the right. A lily pad's (its
 * layer's LAYER_BAR_DOWN) is under the bar of the plant on it, its slot too. Both in the screen's pixels (overlayPixels),
 * at their own size however the lawn is scaled, as the seed bank keeps its own: only where they go follows the lawn.
 */
export class LevelHealthBars {
    private node: Node | null = null
    private graphics: Graphics | null = null
    private readonly slots = new Map<number, UILabel>()

    constructor(private readonly stage: Pick<LevelEntityRenderer, 'layer' | 'addScenery' | 'view' | 'lawnScale'>, private readonly definitions: GameplayDefinitions,
        private readonly ui: UI, private readonly font: BitmapFontAssets) {}

    sync(snapshot: WorldSnapshot): void {
        const bars = GameDebugSettings.hpVisible, numbered = GameDebugSettings.idVisible
        if (!bars && !numbered) {
            if (this.node) this.node.active = false
            return
        }
        const node = this.node ??= this.created()
        node.active = true
        const graphics = this.graphics ??= uiNode({ name: 'Bars', parent: node, graphics: true }).graphics!
        graphics.clear()
        const pixels = overlayPixels(node, this.stage.lawnScale())
        const shown = new Set<number>()
        // Under `at`, where the entity stands on the board, its bar `down` lower, its frame a pixel clear of the `/hitboxes`
        // outline's bottom row, which is under the body's last (Graphics::DrawRect). The board's y runs down from its top, the
        // layer's up from its middle.
        const show = (entity: { entityId: number, slot: number }, at: { x: number, y: number }, parts: Part[], full: number, down = 0) => {
            const left = pixels.x(at.x) - BAR_WIDTH / 2
            const bottom = pixels.y(at.y) - 1 - BAR_GAP - BORDER - BAR_HEIGHT - down
            if (bars) {
                graphics.fillColor = FRAME
                graphics.rect(left - BORDER, bottom - BORDER, BAR_WIDTH + 2 * BORDER, BORDER)
                graphics.rect(left - BORDER, bottom + BAR_HEIGHT, BAR_WIDTH + 2 * BORDER, BORDER)
                graphics.rect(left - BORDER, bottom, BORDER, BAR_HEIGHT)
                graphics.rect(left + BAR_WIDTH, bottom, BORDER, BAR_HEIGHT)
                graphics.fill()
                graphics.fillColor = EMPTY
                graphics.rect(left, bottom, BAR_WIDTH, BAR_HEIGHT)
                graphics.fill()
                let x = left
                for (const { health, color } of parts) {
                    const width = Math.min(left + BAR_WIDTH - x, BAR_WIDTH * Math.max(0, health) / full)
                    if (width <= 0) continue
                    graphics.fillColor = color
                    graphics.rect(x, bottom, width, BAR_HEIGHT)
                    graphics.fill()
                    x += width
                }
            }
            if (!numbered) return
            shown.add(entity.entityId)
            const label = this.slots.get(entity.entityId) ?? this.label(node, entity.entityId), slot = String(entity.slot)
            // Set again, a label is laid out again.
            if (label.text !== slot) label.text = slot
            // Level with the bar's middle, two pixels clear of its frame: a digit starts one in. A label's y runs down to its
            // baseline, under its digits.
            label.setPosition(left + BAR_WIDTH + BORDER + BAR_GAP, (DIGIT_HEIGHT - BAR_HEIGHT) / 2 - bottom)
        }
        // None until its view is made.
        for (const plant of snapshot.plants) {
            const view = this.stage.view(plant.entityId, PlantView)
            if (view) show(plant, view.footing(plant), [{ health: plant.health, color: PLANT }], plant.maxHealth,
                LAYER_BAR_DOWN[plantLayer(this.definitions.plants[plant.typeId])])
        }
        for (const zombie of snapshot.zombies) {
            const { helm, shield } = this.definitions.zombies[zombie.typeId]
            // None of one rising while all of it is under the ground.
            const view = this.stage.view(zombie.entityId, ZombieView)
            if (!view?.hitRects(zombie).body.height) continue
            show(zombie, view.footing(zombie), [
                { health: zombie.health, color: ZOMBIE }, { health: zombie.helmHealth, color: HELM }, { health: zombie.shieldHealth, color: SHIELD },
            ], zombie.maxHealth + (helm?.health ?? 0) + (shield?.health ?? 0))
        }
        for (const [entityId, label] of this.slots) {
            if (shown.has(entityId)) continue
            label.node.destroy()
            this.slots.delete(entityId)
        }
    }

    private created(): Node {
        const { node } = uiNode({ name: 'HealthBars', parent: this.stage.layer })
        this.stage.addScenery(node, DEBUG_OVERLAY_ORDER)
        return node
    }

    private label(parent: Node, entityId: number): UILabel {
        const label = this.ui.label(parent, { text: '', font: this.font, color: Color.WHITE, baseline: true })
        this.slots.set(entityId, label)
        return label
    }
}
