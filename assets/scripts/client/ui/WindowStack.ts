import { _decorator, Component, type EventKeyboard, type Node } from 'cc'
import { UIHoverManager } from '@/client/input/UIHoverManager'
import { UIInput } from './UIInput'

const { ccclass } = _decorator

/**
 * A window, as an operating system's window manager keeps one: a root node among the others in WindowStack's layer,
 * drawn over those before it. On top, it takes the keys (`onKeyDown`) and, `modal`, the pointer, nothing under it
 * hovered or pressed; the level is a window that is not modal, its board and HUD taking the pointer themselves. A window
 * opened from another is owned by it (`own`), as an owned window is: hidden while its owner is hidden (the level under
 * a page), shown again with it, and gone with it.
 */
@ccclass('PvZUIWindow')
export class UIWindow extends Component {
    modal = true
    onKeyDown?: (event: EventKeyboard) => boolean
    private owner: UIWindow | null = null
    private readonly owned = new Set<UIWindow>()
    /** Hidden with its owner, and shown again with it. */
    private hiddenWithOwner = false

    /** From now on `window` is this one's: hidden, shown and gone with it. */
    own(window: UIWindow): void {
        window.owner?.owned.delete(window)
        window.owner = this
        this.owned.add(window)
        if (!this.node.activeInHierarchy && window.node.active) window.hideWithOwner()
    }

    onEnable(): void {
        for (const window of this.owned) {
            if (!window.hiddenWithOwner || !window.node.isValid) continue
            window.hiddenWithOwner = false
            window.node.active = true
        }
        WindowStack.changed()
    }

    onDisable(): void {
        for (const window of this.owned) if (window.node.isValid && window.node.active) window.hideWithOwner()
        WindowStack.changed()
    }

    onDestroy(): void {
        this.owner?.owned.delete(this)
        for (const window of this.owned) if (window.node.isValid) window.node.destroy()
        this.owned.clear()
        WindowStack.changed()
    }

    private hideWithOwner(): void {
        this.hiddenWithOwner = true
        this.node.active = false
    }
}

/**
 * The windows (UIWindow), as a window manager keeps them: the layer's children, in one order from the bottom up, as the
 * original keeps its widgets in one list (WidgetManager::AddWidget, AddBaseModal). What opens goes on top and takes the
 * input; what closes goes alone, those under it as they were. The level, the menu's pages and the dialogs are all
 * windows; what is not one (the advice, the frame rate) takes no part.
 */
export class WindowStack {
    private static root: Node | null = null

    /** The node the windows stand in, each a child of it; none before start (a dialog then opens on its parent). */
    static get layer(): Node | null { return this.root }

    static start(layer: Node): void {
        this.root = layer
        UIHoverManager.modalRoot = () => this.modalRoot
    }

    static stop(): void {
        this.root = null
        UIHoverManager.modalRoot = () => null
    }

    /** The window on top: the last active one among the layer's children. */
    static get top(): UIWindow | null {
        const children = this.root?.children ?? []
        for (let index = children.length - 1; index >= 0; index--) {
            const window = children[index].activeInHierarchy ? children[index].getComponent(UIWindow) : null
            if (window) return window
        }
        return null
    }

    /** The root of the window on top while it is modal; none while it is the level, or there is none. */
    static get modalRoot(): Node | null {
        const top = this.top
        return top?.modal ? top.node : null
    }

    /**
     * Makes `node` a window on top of the others, taking the keys with `onKeyDown`, owned by the window `owner` stands in
     * (none for the layer itself).
     */
    static open(node: Node, { owner, modal = true, onKeyDown }: {
        owner?: Node, modal?: boolean, onKeyDown?: (event: EventKeyboard) => boolean,
    } = {}): UIWindow {
        const window = node.getComponent(UIWindow) ?? node.addComponent(UIWindow)
        window.modal = modal
        window.onKeyDown = onKeyDown
        if (node.parent) node.setSiblingIndex(node.parent.children.length - 1)
        const ownerWindow = owner && owner !== node ? this.windowOf(owner) : null
        if (ownerWindow && ownerWindow !== window) ownerWindow.own(window)
        this.changed()
        return window
    }

    /** The window `node` stands in: itself, or its nearest ancestor that is one. */
    static windowOf(node: Node | null): UIWindow | null {
        for (let at = node; at; at = at.parent) {
            const window = at.getComponent(UIWindow)
            if (window) return window
        }
        return null
    }

    /** A key for the window on top, after a focused text input's. */
    static handleKey(event: EventKeyboard): boolean {
        if (UIInput.handleKey(event)) return true
        return this.top?.onKeyDown?.(event) ?? false
    }

    /** The windows changed: the hover states follow the one on top. */
    static changed(): void { UIHoverManager.modalChanged() }
}
