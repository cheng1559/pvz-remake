import assert from 'node:assert/strict'
import test from 'node:test'
import { loadScript } from '../loadScript'

class FakeNode {
    readonly children: FakeNode[] = []
    parent: FakeNode | null = null
    active = true
    isValid = true
    private readonly components: object[] = []
    constructor(readonly name: string, parent?: FakeNode) {
        if (parent) { this.parent = parent; parent.children.push(this) }
    }
    get activeInHierarchy(): boolean { return this.active && (!this.parent || this.parent.activeInHierarchy) }
    getComponent(type: new () => object) { return this.components.find(component => component instanceof type) ?? null }
    addComponent(type: new () => object) {
        const component = Object.assign(new type(), { node: this })
        this.components.push(component)
        return component
    }
    setSiblingIndex(index: number) {
        const siblings = this.parent!.children
        siblings.splice(siblings.indexOf(this), 1)
        siblings.splice(index, 0, this)
    }
    destroy() { this.isValid = false }
}

test('windows stand as a window manager keeps them: the last active on top takes the keys and, modal, the pointer; an owned window hides, shows and goes with its owner', () => {
    const hover = { modalRoot: (): unknown => null, modalChanged() {} }
    const modules: Record<string, unknown> = {
        cc: { _decorator: { ccclass: () => (value: unknown) => value }, Component: class {} },
        '@/client/input/UIHoverManager': { UIHoverManager: hover },
        './UIInput': { UIInput: { handleKey: () => false } },
    }
    const { WindowStack, UIWindow } = loadScript('assets/scripts/client/ui/WindowStack.ts', id => modules[id] ?? {})
    const layer = new FakeNode('layer'), keys: string[] = []
    const key = (name: string) => () => { keys.push(name); return true }
    const lifecycle = (node: FakeNode) => node.getComponent(UIWindow) as { onEnable(): void, onDisable(): void, onDestroy(): void }
    WindowStack.start(layer)
    try {
        const level = new FakeNode('level', layer)
        new FakeNode('advice', layer)
        WindowStack.open(level, { modal: false, onKeyDown: key('level') })
        assert.deepEqual(layer.children.map(node => node.name), ['advice', 'level'], 'what opens goes on top')
        assert.deepEqual([WindowStack.top.node, hover.modalRoot()], [level, null], 'the level is not modal: its board takes the pointer')
        const options = new FakeNode('options', layer), almanac = new FakeNode('almanac', layer)
        WindowStack.open(options, { owner: level, onKeyDown: key('options') })
        WindowStack.open(almanac, { onKeyDown: key('almanac') })
        assert.deepEqual([WindowStack.top.node, hover.modalRoot()], [almanac, almanac])
        WindowStack.handleKey({})
        // The level hides under the page, and its options with it; the page gone, they are back as they were, on top.
        level.active = false
        lifecycle(level).onDisable()
        assert.equal(options.active, false)
        almanac.active = false
        level.active = true
        lifecycle(level).onEnable()
        assert.deepEqual([options.active, WindowStack.top.node], [true, options])
        WindowStack.handleKey({})
        assert.deepEqual(keys, ['almanac', 'options'], 'a key goes to the window on top alone')
        // A message over the options is theirs, and goes with them.
        const message = new FakeNode('message', layer)
        WindowStack.open(message, { owner: new FakeNode('button', options) })
        lifecycle(options).onDestroy()
        assert.equal(message.isValid, false)
        assert.equal(WindowStack.windowOf(new FakeNode('label', almanac)).node, almanac)
    } finally { WindowStack.stop() }
})
