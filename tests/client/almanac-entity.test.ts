import assert from 'node:assert/strict'
import test from 'node:test'
import { loadScript } from '../loadScript'
import * as gameplayModule from '@/shared/content/gameplay'
import * as zombieStatesModule from '@/shared/content/zombieStates'

/** A node of the stubbed engine: where it is, and the components put on it. */
class Node {
    isValid = true
    active = true
    position = { x: 0, y: 0 }
    readonly components: Array<{ ready: Promise<void> }> = []
    constructor(readonly name: string, readonly parent?: Node) {}
    setPosition(x: number, y: number) { this.position = { x, y } }
    addComponent<T extends { node?: Node, ready: Promise<void> }>(Type: new () => T): T {
        const component = new Type()
        component.node = this
        this.components.push(component)
        return component
    }
}

/** AlmanacEntityView with the engine and the views stubbed: the zombies it asks for. */
function load() {
    const made: unknown[] = []
    const uiNode = ({ name, parent, position }: { name: string, parent: Node, position?: { x: number, y: number } }) => {
        const node = new Node(name, parent)
        if (position) node.setPosition(position.x, position.y)
        return { node }
    }
    const modules: Record<string, unknown> = {
        cc: { Component: class { node?: Node }, isValid: (node?: Node) => !!node?.isValid, Mask: { Type: { GRAPHICS_RECT: 0 } }, Node,
            _decorator: { ccclass: () => (value: unknown) => value } },
        '@/client/view/uiNode': { uiNode },
        '@/client/view/offBoard': {
            createOffBoardZombie: async (_node: Node, typeId: string, options?: object) => {
                made.push([typeId, options && { ...options }])
                return { players: ['body'], destroy() {} }
            },
        },
        '@/core/GameClock': { gameClock: { delta: () => 0 } },
        '@/client/game/loadIntegratedGameContent': {
            loadIntegratedGameContent: async () => ({ presentation: { zombies: { 'pvz:zomboni': { almanacOffset: [-30, 5] } } } }),
        },
    }
    const { AlmanacEntityView } = loadScript('assets/scripts/client/screens/AlmanacEntityView.ts', id => modules[id] ?? {})
    const show = async (...args: unknown[]) => {
        const root: Node = AlmanacEntityView.create(new Node('Page'), 'zombies', ...args)
        await root.components[0].ready
        return root
    }
    return { show, made }
}

test("the almanac moves a zombie by its almanacOffset inside the clip it is given, and poses one as its packet holds it", async () => {
    const { show, made } = load()
    // AlmanacDialog::DrawZombies: the Zomboni 30 left and 5 lower in the large window, whose clip stays where it is.
    const window = { x: 517, y: 124, width: 197, height: 187 }
    const moved = await show('pvz:zomboni', 559, 175, { clip: window })
    assert.deepEqual([moved.position, moved.parent!.position], [{ x: 559 - 30 - 517, y: -(175 + 5) + 124 }, { x: 517, y: -124 }])
    // Without a clip: where it is given, so moved, standing as any zombie off the board.
    const card = await show('pvz:zomboni', 548, 120)
    assert.deepEqual([card.position, made[1]], [{ x: 548 - 30, y: -(120 + 5) }, ['pvz:zomboni', undefined]])
    // As its packet holds it (a bobsled team riding its sled, at the end of its jump).
    await show('pvz:bobsled', 548, 120, { pose: { clip: 'jump', at: 1 } })
    assert.deepEqual(made[2], ['pvz:bobsled', { pose: 'jump', at: 1 }])
})

test('Zombie::HasShadow: a bobsled team on its sled has no shadow, on the board and off it; one of it on its own has its shadow', () => {
    const base = { ZombieView: class {
        protected hasShadow(): boolean { return true }
        protected own(zombie: { own?: Record<string, unknown> }, field: string, read: (value: unknown, name: string) => unknown): unknown {
            const value = zombie.own?.[field]
            return value === undefined ? undefined : read(value, field)
        }
    } }
    const modules: Record<string, unknown> = { './ZombieView': base, '@/shared/content/gameplay': gameplayModule, '@/shared/content/zombieStates': zombieStatesModule }
    const { BobsledView } = loadScript('assets/scripts/client/zombies/BobsledView.ts', id => modules[id] ?? {})
    const at = (clip: string, own?: object, stage?: object) => Object.assign(Object.create(BobsledView.prototype), { context: { stage } })
        .hasShadow({ animations: { body: { clip, time: 0 } }, ...own ? { own } : {} })
    // Off the board: the leader posed on its jump (its packet's, a seed's card) and a rider of it; on its own, standing.
    assert.deepEqual([at('jump'), at('jump', { place: 2, phase: 'board' }), at('idle')], [false, false, true])
    // On the board: riding, pushing, and let go.
    assert.deepEqual([at('jump', { place: 0, phase: 'board' }, {}), at('push', { place: 0, phase: 'push' }, {}), at('walk', {}, {})], [false, true, true])
})
