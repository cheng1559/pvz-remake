import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

test('the facing-right corrections (facingRightOffsetX) follow from the original’s numbers', () => {
    const presentation = read('mods/pvz-base/presentation/definitions/zombies.json')
    const gameplay = read('mods/pvz-base/gameplay/definitions/zombies.json')
    const pole = presentation['pvz:pole_vaulter'], plain = presentation['pvz:normal']
    // The original's clips: the plain zombie's offset, the pole vaulter's moved by its GetDrawPos (-6, -11).
    assert.deepEqual([pole.clips.run.x, pole.clips.run.y], [plain.clips.walk.x - 6, plain.clips.walk.y + 11])
    // Its packet stands 5 left of the plain zombie's at 0.35: its body 14.29 further right in its frame.
    const inFrame = (plain.packet.x - pole.packet.x) / pole.packet.scale
    assert.ok(Math.abs(gameplay['pvz:pole_vaulter'].facingRightOffsetX - (6 + inFrame)) < 0.01, 'put down, its GetDrawPos too')
    // The football zombie's packet has its own scale: its body and the plain zombie's line up in the packet's middle
    // (x = 25 of its 50), which for one scale is the pole vaulter's reckoning. Its GetDrawPos moves it only up.
    const football = presentation['pvz:football'], middle = 25
    const footballInFrame = (middle - football.packet.x) / football.packet.scale - (middle - plain.packet.x) / plain.packet.scale
    assert.ok(Math.abs(gameplay['pvz:football'].facingRightOffsetX - footballInFrame) < 0.01, `${footballInFrame}`)
    assert.deepEqual([football.clips.walk.x, football.clips.walk.y], [plain.clips.walk.x, plain.clips.walk.y + 16])
    // The dancers, by the same reckoning, take back the 6 they turn round further left than the others (turnedOffsetX).
    for (const id of ['pvz:dancer', 'pvz:backup_dancer']) {
        const dancer = presentation[id], inFrame = (middle - dancer.packet.x) / dancer.packet.scale - (middle - plain.packet.x) / plain.packet.scale
        assert.ok(Math.abs(gameplay[id].facingRightOffsetX - (inFrame - dancer.turnedOffsetX)) < 0.01, `${id}: ${inFrame - dancer.turnedOffsetX}`)
    }
    // The snorkel zombie, the Zomboni and the dolphin rider, which the original never puts down facing right, the same way:
    // the Zomboni takes back its GetDrawPos too (its clips 68 right of the plain zombie's) and the 136 it turns round further
    // left. The original has no packet of the dolphin rider. Its packet centers it with its dolphin, which has no rect, so it
    // is reckoned by its body alone: the rider's without its dolphin would stand in the packet's first frame (anim_idle,
    // ReanimatorCache::MakeCachedZombieFrame) where the plain zombie's does at x -0.62, as the lone bobsled zombie's.
    const bodyPacketX: Record<string, number> = { 'pvz:dolphin_rider': -0.62 }
    for (const id of ['pvz:snorkel', 'pvz:zomboni', 'pvz:dolphin_rider']) {
        const zombie = presentation[id], packetX = bodyPacketX[id] ?? zombie.packet.x
        const inFrame = (middle - packetX) / zombie.packet.scale - (middle - plain.packet.x) / plain.packet.scale
        const expected = inFrame - (zombie.clips.idle.x - plain.clips.idle.x) - (zombie.turnedOffsetX ?? 0)
        assert.ok(Math.abs(gameplay[id].facingRightOffsetX - expected) < 0.01, `${id}: ${expected}`)
    }
    // So put down facing right, the Zomboni's rect (mirrored across Zombie::mWidth, 120) lies within 1.5 of where it does facing left.
    const { body } = gameplay['pvz:zomboni']
    assert.ok(Math.abs(120 - body.x - body.width + gameplay['pvz:zomboni'].facingRightOffsetX - body.x) < 1.6)
})

test('the dirt of a zombie coming up lies under its feet, where its shadow is, turned round with it on the plants side', async () => {
    const { riseDirt } = await import('@/client/zombies/zombieParts')
    const presentation = read('mods/pvz-base/presentation/definitions/zombies.json')
    for (const id of ['pvz:normal', 'pvz:backup_dancer']) {
        const { shadow } = presentation[id], at = { x: 100, y: 200 }
        assert.deepEqual(riseDirt(at, shadow), { x: 160, y: 310, mirrored: false }, `${id}: where the original puts it`)
        // Zombie::DrawShadow: walking right, its shadow lies 12 further left (backwardsX), and so does its dirt.
        assert.deepEqual(riseDirt({ ...at, team: 'plants' }, shadow), { x: 160 + shadow.backwardsX - shadow.x, y: 310, mirrored: true }, id)
        assert.equal(shadow.backwardsX - shadow.x, -12, id)
    }
    // Out of a grave, through its dirt where the original puts it, turned round with a stone of the plants' side about
    // the stone's middle, whatever its shadow: the zombie comes up 25 left of the cell, and the stone's corner (its
    // presentation's `cell`) and width (a fifth of its atlas) are the base game's.
    const { shadow } = presentation['pvz:normal'], at = { x: 100, y: 200 }
    const [cornerX] = read('mods/pvz-base/presentation/definitions/grid-items.json')['pvz:grave'].cell
    const width = read('mods/pvz-base/content.json').resources.sprites['pvz:tombstones'].width / 5
    for (const offsetX of [-5, 0, 4]) {
        const middle = at.x + 25 + offsetX + cornerX + width / 2
        assert.deepEqual(riseDirt({ ...at, team: 'plants' }, shadow, offsetX), { x: 2 * middle - 160, y: 310, mirrored: true }, `${offsetX}`)
        assert.deepEqual(riseDirt(at, shadow, offsetX), { x: 160, y: 310, mirrored: false }, `${offsetX}`)
    }
})
