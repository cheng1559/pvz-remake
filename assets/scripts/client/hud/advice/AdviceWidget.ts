import { clipFps, clipNamed, prepareClips } from '@/client/reanim/clips'
import type { AnimationDefinition, ClientAnimationClip } from '@/shared/content/presentation'
import { Color, Graphics, Node } from 'cc'
import { uiNode } from '@/client/view/uiNode'
import { fitViewport } from '@/client/view/ClientViewport'
import type { BitmapFontAssets } from '@/client/font/BitmapFontAssets'
import { FontMetricsUtil } from '@/client/font'
import type { UI } from '@/client/ui/UI'
import type { UILabel } from '@/client/ui/UILabel'
import { loadedReanim } from '@/client/reanim/ReanimAssets'
import { animateCurve } from '@/shared/content/animation'
import { type Reanim, sampleReanimTrack } from '@/shared/content/reanim'
import { type AdviceStyle, adviceTicks } from '@/shared/protocol/index'

/** What it draws: a message, its style, the ticks it has shown and, unless it stays, those it shows in all. */
export interface AdviceDrawing { message: string, style: AdviceStyle, shownTicks: number, totalTicks?: number }

const ADVICE_HINT_Y = 527
const ADVICE_HINT_HEIGHT = 55
const ADVICE_TUTORIAL_LEVEL1_Y = 400
const ADVICE_TUTORIAL_LEVEL1_HEIGHT = 110
const ADVICE_TUTORIAL_LEVEL2_Y = 476
const ADVICE_TUTORIAL_LEVEL2_HEIGHT = 100
const ADVICE_WIDTH = 800
/** MESSAGE_STYLE_HUGE_WAVE: red text on a baseline at y=330, coming and going by TextFadeOn. */
const ADVICE_HUGE_WAVE_Y = 330
const PVZ_NATIVE_FONT_SIZE = 0
const ADVICE_TEXT_SIZE = PVZ_NATIVE_FONT_SIZE
const ADVICE_TEXT_OFFSET_Y = -4
const ADVICE_TEXT_MIN_ALPHA = 192

/**
 * MessageWidget's drawing: a level's hint as its server has it (draw: which, how long it has shown, the rest of its time),
 * or a message of the client's own outside a level (show, update, clear: it goes after its style's time).
 */
export class AdviceWidget {
    readonly node: Node

    private readonly clips: AnimationDefinition
    private fade?: { clip: ClientAnimationClip, fps: number }
    private readonly _font: BitmapFontAssets
    private readonly _backdrop: Graphics
    private readonly _label: UILabel
    private _style: AdviceStyle = 'hint'
    /** Ticks since the message came up: how far the huge wave's has come in. */
    private _shownTicks = 0
    /** The ticks it shows in all; none while it stays. */
    private _totalTicks?: number
    private _pulseTick = 0
    private _width = ADVICE_WIDTH
    private _height = ADVICE_HINT_HEIGHT

    constructor(args: {
        ui: UI
        node?: Node
        parent: Node
        layer?: number
        font: BitmapFontAssets
    }) {
        this.clips = args.ui.assets.presentation.clips
        this._font = args.font
        const parts = uiNode({
            node: args.node,
            name: 'AdviceWidget',
            parent: args.parent,
            layer: args.layer,
            anchor: { x: 0.5, y: 0.5 },
            size: { width: ADVICE_WIDTH, height: ADVICE_HINT_HEIGHT },
            position: { x: ADVICE_WIDTH / 2, y: -(ADVICE_HINT_Y + ADVICE_HINT_HEIGHT / 2) },
            graphics: true,
            opacity: 255,
        })
        this.node = parts.node
        this._backdrop = parts.graphics!

        this._label = args.ui.label(this.node, {
            text: '', font: this._font, fontSize: ADVICE_TEXT_SIZE, width: ADVICE_WIDTH - 40, align: 'center',
        })
        this._label.node.name = 'AdviceLabel'
        fitViewport(this.node, size => {
            this._width = size.width
            this._applyLayout()
            this._drawBackdrop()
        })
        this.node.active = false
    }

    /** The huge wave's TextFadeOn clips, for a widget that shows it. */
    static loadAssets(clips: AnimationDefinition): Promise<void> {
        return prepareClips([clipNamed(clips, 'pvz:advice-enter'), clipNamed(clips, 'pvz:advice-leave')])
    }

    /** MessageWidget::Draw of `drawing`, the pulse where `pulseTick` has it; none without one. */
    draw(drawing: AdviceDrawing | null, pulseTick: number) {
        if (!this.node.isValid) return
        this._pulseTick = pulseTick
        if (!drawing) {
            this.clear()
            return
        }
        this._style = drawing.style
        this._shownTicks = drawing.shownTicks
        this._totalTicks = drawing.totalTicks
        if (this._label.text !== drawing.message) this._label.text = drawing.message
        this._applyLayout()
        this.node.active = true
        this._drawBackdrop()
    }

    /** A message of the client's own (outside a level): it shows in `style` for as long as its style has it (adviceTicks). */
    show(message: string, style: AdviceStyle = 'hint') {
        const total = adviceTicks(style)
        this.draw({ message, style, shownTicks: 0, ...(total === undefined ? {} : { totalTicks: total }) }, this._pulseTick)
    }

    /** The client's own message goes on `ticks`, and goes once its time is through. */
    update(ticks: number, pulseTick?: number) {
        if (pulseTick != null) this._pulseTick = pulseTick
        if (!this.node.isValid || !this.node.active) return
        const shown = this._shownTicks + ticks, total = this._totalTicks
        if (total !== undefined && shown >= total) this.clear()
        else this.draw({ message: this._label.text, style: this._style, shownTicks: shown, ...(total === undefined ? {} : { totalTicks: total }) }, this._pulseTick)
    }

    /** It draws nothing. */
    clear() {
        if (!this.node.isValid) return
        this._label.text = ''
        this._backdrop.clear()
        this.node.active = false
        this.node.setScale(1, 1, 1)
        uiNode({ node: this.node, opacity: 255 })
    }

    /** The ticks left of the message; a great many while it stays. */
    private _remainingTicks(): number {
        return this._totalTicks === undefined ? Number.MAX_SAFE_INTEGER : this._totalTicks - this._shownTicks
    }

    private _applyLayout() {
        if (this._style === 'huge-wave') {
            this._applyHugeWave()
            return
        }
        const layout = this._layout()
        const labelWidth = this._width - 40
        this._label.color = layout.textColor
        this._label.renderer.fontSize = layout.fontSize
        this._label.renderer.lineSpacing = layout.lineHeight
        this._label.renderer.maxWidth = labelWidth
        this._label.renderer.forceRebuild()
        const text = this._measureText(layout.fontSize, labelWidth)
        // Grow upward beyond one hint line or two tutorial lines, preserving the bottom edge and padding.
        this._height = layout.height + Math.max(0, text.height - text.defaultHeight)
        uiNode({ node: this.node, size: { width: this._width, height: this._height } })
        this.node.setPosition(ADVICE_WIDTH / 2, -(layout.y + layout.height - this._height / 2), 0)
        uiNode({ node: this._label.node, size: { width: labelWidth, height: this._height }, anchor: { x: 0, y: 1 } })
        const textTop = layout.textOffsetY + Math.trunc((this._height - text.height) / 2) - text.ascentPadding
        this._label.node.setPosition(-labelWidth / 2, this._height / 2 - textTop, 0)
        this._syncTransform()
    }

    /**
     * MessageWidget::DrawReanimatedText for the huge wave: TextFadeOn's locator scales the text about the middle of its
     * baseline and fades it, coming in as it shows and leaving `_slideOffTicks` before it ends (MessageWidget::Update).
     */
    private _applyHugeWave() {
        const labelWidth = this._width - 40
        this._label.color = new Color(255, 0, 0, 255)
        this._label.renderer.fontSize = ADVICE_TEXT_SIZE
        this._label.renderer.lineSpacing = 0
        this._label.renderer.maxWidth = labelWidth
        this._label.renderer.forceRebuild()
        const metrics = FontMetricsUtil.getMetrics(this._font?.config ?? null)
        this._height = 0
        uiNode({ node: this.node, size: { width: this._width, height: 0 } })
        this.node.setPosition(ADVICE_WIDTH / 2, -ADVICE_HUGE_WAVE_Y, 0)
        uiNode({ node: this._label.node, size: { width: labelWidth, height: metrics.height }, anchor: { x: 0, y: 1 } })
        this._label.node.setPosition(-labelWidth / 2, metrics.ascent, 0)
        const slideOff = this._slideOffTicks()
        const remaining = this._remainingTicks(), entering = remaining > slideOff
        const clip = clipNamed(this.clips, entering ? 'pvz:advice-enter' : 'pvz:advice-leave')
        const data = loadedReanim(clip.reanimId)?.data
        if (data && this.fade?.clip !== clip) this.fade = { clip, fps: clipFps(clip, data.fps) }
        // anim_leave starts on the tick after the message reaches its slide-off time.
        const ticks = entering ? this._shownTicks : slideOff - remaining - 1
        const pose = data && this.fade && heldPose(data, this.fade.fps, ticks)
        this.node.setScale(pose?.scaleX ?? 1, pose?.scaleY ?? 1, 1)
        uiNode({ node: this.node, opacity: Math.round(255 * (pose?.alpha ?? 1)) })
    }

    /** MessageWidget::LayoutReanimText: the label's length in bytes (UTF-8) and 100 more. */
    private _slideOffTicks(): number {
        let bytes = 0
        for (const char of this._label.text) {
            const code = char.codePointAt(0)!
            bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
        }
        return bytes + 100
    }

    private _drawBackdrop() {
        const layout = this._layout()
        this._backdrop.clear()
        if (layout.backdropAlpha <= 0) return

        this._backdrop.fillColor = new Color(0, 0, 0, layout.backdropAlpha)
        this._backdrop.fillRect(-this._width / 2, -this._height / 2, this._width, this._height)
    }

    private _syncTransform() {
        this.node.setScale(1, 1, 1)
        uiNode({ node: this.node, opacity: 255 })
    }

    private _layout() {
        return {
            ...this._place(),
            textOffsetY: ADVICE_TEXT_OFFSET_Y,
            textColor: new Color(253, 245, 173, this._pulseAlpha()),
            fontSize: ADVICE_TEXT_SIZE,
            lineHeight: 0,
            backdropAlpha: this._style === 'huge-wave' ? 0 : 128,
        }
    }

    /** MessageWidget::Draw: the first tutorial's band, the later ones' (the achievement's and the tall hint's too) or the hint's. */
    private _place(): { y: number, height: number } {
        switch (this._style) {
            case 'tutorial-level1':
            case 'tutorial-level1-stay':
                return { y: ADVICE_TUTORIAL_LEVEL1_Y, height: ADVICE_TUTORIAL_LEVEL1_HEIGHT }
            case 'tutorial-level2':
            case 'tutorial-later':
            case 'tutorial-later-stay':
            case 'achievement':
            case 'hint-tall-unlock':
                return { y: ADVICE_TUTORIAL_LEVEL2_Y, height: ADVICE_TUTORIAL_LEVEL2_HEIGHT }
            case 'hint':
            case 'hint-long':
            case 'hint-stay':
                return { y: ADVICE_HINT_Y, height: ADVICE_HINT_HEIGHT }
            case 'huge-wave':
                return { y: ADVICE_HUGE_WAVE_Y, height: 0 }
        }
    }

    private _measureText(fontSize: number, labelWidth: number) {
        const fontConfig = this._font?.config ?? null
        const metrics = FontMetricsUtil.getMetrics(fontConfig)
        if (metrics.height <= 0) {
            const height = this._label.renderer.contentHeight
            return { height, defaultHeight: height, ascentPadding: 0 }
        }

        const rawConfig = fontConfig?.json as { defaultPointSize?: number } | undefined
        const defaultPointSize = rawConfig?.defaultPointSize ?? fontSize
        const pointSize = fontSize > 0 ? fontSize : defaultPointSize
        const scale = defaultPointSize > 0 ? pointSize / defaultPointSize : 1
        const wrapped = FontMetricsUtil.measureWordWrapped(
            fontConfig,
            this._label.text,
            scale > 0 ? labelWidth / scale : labelWidth,
        )
        const lineCount = Math.max(1, wrapped.lineWidths.length)
        const wrappedHeight = (
            metrics.height - metrics.ascentPadding + Math.max(0, lineCount - 1) * metrics.lineSpacing
        ) * scale
        const defaultLines = this._place().height === ADVICE_HINT_HEIGHT ? 1 : 2
        return {
            height: wrappedHeight,
            defaultHeight: (metrics.height - metrics.ascentPadding + (defaultLines - 1) * metrics.lineSpacing) * scale,
            ascentPadding: metrics.ascentPadding * scale,
        }
    }

    /** MessageWidget::Draw: from its least alpha to full and back every 75 ticks, lingering bright. */
    private _pulseAlpha() {
        return animateCurve(75, 0, this._pulseTick % 75, ADVICE_TEXT_MIN_ALPHA, 255, 'bounce-slow-middle')
    }
}

/**
 * A TextFadeOn clip's locator after `ticks` played at `fps` frames a second, held on its last frame
 * (Reanimation::Update, REANIM_PLAY_ONCE_AND_HOLD); nothing while the clip is not loaded.
 */
function heldPose(clip: Reanim, fps: number, ticks: number) {
    const track = clip.tracks.find(track => track.id === 'locator_text')
    if (!track) return null
    const frames = Math.round(clip.durationSeconds * clip.fps)
    const played = Math.min(1, Math.max(0, ticks) / 100 * fps / frames)
    return sampleReanimTrack(track, played * (frames - 1) / clip.fps)
}
