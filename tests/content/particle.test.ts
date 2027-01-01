import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readBaseContent } from '../../tools/mod/content'
import { parseParticle } from '@/shared/content/particle'
import { KernelParticles, packParticleEmitters } from '@/shared/kernel/particles'
import { drawParticles as render } from './particle-draw'

const track = (low: number, high = low) => ({ nodes: [{ time: 0, low, high }] })
function peasplat() {
    return { schemaVersion: 3, id: 'pvz:peasplat', emitters: [{
        sprite: 'pvz:pea_particles', columns: 3, rows: 1, firstFrame: 0, frameCount: 3,
        systemDuration: track(20), particleDuration: track(20), spawnMinActive: track(6, 10),
        spawnMaxLaunched: track(10), emitterRadius: track(0, 10), launchSpeed: track(150),
        randomLaunchSpin: true, particleScale: track(.8, 1.2),
        fields: [{ type: 'friction', x: track(.1), y: track(.1) },
            { type: 'acceleration', x: track(0), y: track(10) }],
    }] }
}

test('one particle schema parses built-in and Mod definitions with complete emitter capabilities', () => {
    const parsed = parseParticle(peasplat())
    assert.equal(parsed.emitters[0].fields[1].type, 'acceleration')
    assert.equal(parsed.emitters[0].particleStretch.nodes[0].low, 1)
    const particles = readBaseContent().resources.particles
    assert.ok(Object.keys(particles).length > 0)
    for (const [id, file] of Object.entries(particles)) {
        const particle = parseParticle(JSON.parse(readFileSync(`mods/pvz-base/${file}`, 'utf8')))
        assert.equal(particle.id, id)
    }
})

test('particle format rejects obsolete, unsupported and unsafe definitions', () => {
    const invalid = (change: (value: any) => void) => {
        const value = structuredClone(peasplat()); change(value)
        return () => parseParticle(value)
    }
    assert.throws(invalid(value => { value.schemaVersion = 2 }), /schemaVersion must be 3/)
    assert.throws(invalid(value => { value.extra = true }), /not supported/)
    assert.throws(invalid(value => { value.id = 'peasplat' }), /qualified ID/)
    assert.throws(invalid(value => { value.emitters[0].sprite = '../pea' }), /qualified ID/)
    assert.throws(invalid(value => { value.emitters[0].spawnMinActive.nodes[0].high = 5000 }), /must be between -4096 and 4096/)
    assert.throws(invalid(value => { value.emitters[0].emitterOffsetX = track(Infinity) }), /must be finite/)
    assert.throws(invalid(value => { value.emitters[0].particleLoops = 'yes' }), /must be boolean/)
    assert.throws(invalid(value => { value.emitters[0].fields[0].type = 'invalid' }), /type is invalid/)
})

test('particle replay is deterministic across tick batching, seeds and emitter offsets', () => {
    const definition = parseParticle(peasplat())
    const left = new KernelParticles(packParticleEmitters(definition.emitters), 123, 1)
    const replay = new KernelParticles(packParticleEmitters(definition.emitters), 123, 1)
    const different = new KernelParticles(packParticleEmitters(definition.emitters), 456, 1)
    const movedDefinition = peasplat()
    Object.assign(movedDefinition.emitters[0], { emitterOffsetX: track(25), emitterOffsetY: track(35) })
    const moved = new KernelParticles(packParticleEmitters(parseParticle(movedDefinition).emitters), 123, 1)
    try {
        left.step(8); different.step(8); moved.step(8)
        for (let i = 0; i < 8; i++) replay.step()
        assert.deepEqual(render(left), render(replay))
        assert.notDeepEqual(render(left), render(different))
        const baseline = render(left), offset = render(moved)
        baseline.forEach((particle, index) => {
            assert.ok(Math.abs(offset[index].x - particle.x - 25) < 1e-3)
            assert.ok(Math.abs(offset[index].y - particle.y + 35) < 1e-3)
        })
    } finally { for (const system of [left, replay, different, moved]) system.dispose() }
})


test("the newspaper zombie's glasses go under as its head does: they start to fade as far down, and end no higher", () => {
    const file = readBaseContent().resources.particles['pvz:zombienewspaperheadpool']
    const source = JSON.parse(readFileSync(`mods/pvz-base/${file}`, 'utf8'))
    // How far down from where it starts each is as it starts to fade, on average, and the least it is as it is gone.
    const [head, glasses] = ['Head', 'Glasses'].map(name => {
        const emitters = source.emitters.filter((emitter: { name: string }) => emitter.name === name)
        const data = packParticleEmitters(parseParticle({ ...source, emitters }).emitters)
        let fades = 0, gone = Infinity
        for (let seed = 1; seed <= 50; seed++) {
            const system = new KernelParticles(data, seed, 1)
            try {
                let first: number | undefined, down = 0, faded = false
                for (let tick = 0; tick < 100; tick++) {
                    system.step()
                    const [particle] = render(system)
                    if (!particle) break
                    down = (first ??= particle.y) - particle.y
                    if (!faded && particle.alpha < 255) {
                        faded = true
                        fades += down / 50
                    }
                }
                assert.ok(faded, name)
                gone = Math.min(gone, down)
            } finally { system.dispose() }
        }
        return { fades, gone }
    })
    assert.ok(Math.abs(glasses.fades - head.fades) < 5, `${glasses.fades} and ${head.fades}`)
    assert.ok(glasses.gone >= head.gone, `${glasses.gone} and ${head.gone}`)
})

test("Differs from the original: the bobsled's wreck goes on as its leader drew it crashing: left at half the team's speed and 50 more easing out, 5 down over its first half, fading out over its last fifth", () => {
    const file = readBaseContent().resources.particles['pvz:bobsledwreck']
    const data = packParticleEmitters(parseParticle(JSON.parse(readFileSync(`mods/pvz-base/${file}`, 'utf8'))).emitters)
    for (let seed = 1; seed <= 20; seed++) {
        const system = new KernelParticles(data, seed, 1)
        try {
            const drawn = Array.from({ length: 152 }, () => { system.step(); return render(system)[0] })
            const last = drawn.findIndex(particle => !particle) - 1, first = drawn[0]!, end = drawn[last]!
            assert.ok(last >= 147 && last <= 149, `${seed}: ${last}`)
            // A crashing team's speed is 0.23 to 0.37 a tick, half of it the wreck's.
            const left = first.x - end.x - 50
            assert.ok(left >= 0.115 * last - 0.5 && left <= 0.185 * last + 0.5, `${seed}: ${left}`)
            assert.ok(drawn.slice(1, last + 1).every((particle, index) => particle!.x < drawn[index]!.x), `${seed}: ever left`)
            for (const at of [80, last]) assert.ok(Math.abs(first.y - drawn[at]!.y - 5) < 0.1, `${seed}: ${first.y - drawn[at]!.y} down at ${at}`)
            assert.ok(drawn.slice(0, 119).every(particle => particle!.alpha === 255) && end.alpha < 20, `${seed}: ${end.alpha}`)
        } finally { system.dispose() }
    }
})

test('original particle easing, bounce and random distributions reach the shared kernel', () => {
    const definition = (curve: string, distribution?: string) => parseParticle({ schemaVersion: 3, id: 'pvz:curve', emitters: [{
        sprite: 'pvz:star', systemDuration: track(101), particleDuration: track(201),
        spawnMinActive: track(1), spawnMaxLaunched: track(1),
        systemAlpha: { nodes: [{ time: 0, low: 0, high: 0, curve }, { time: 1, low: 1, high: 1 }] },
        particleScale: { nodes: [{ time: 0, low: 0, high: 1, ...(distribution ? { distribution } : {}) }] },
    }] })
    for (const [curve, expected] of [['ease-in', 16], ['ease-out', 112], ['ease-in-out', 40], ['fast-in-out', 96], ['bounce', 128]] as const) {
        const particles = new KernelParticles(packParticleEmitters(definition(curve).emitters), 1, 1)
        try { particles.step(26); assert.equal(render(particles)[0].alpha, expected, curve) }
        finally { particles.dispose() }
    }
    const linear = new KernelParticles(packParticleEmitters(definition('linear').emitters), 42, 1)
    const eased = new KernelParticles(packParticleEmitters(definition('linear', 'ease-in').emitters), 42, 1)
    try {
        linear.step(); eased.step()
        assert.ok(Math.abs(render(eased)[0].a - render(linear)[0].a ** 2) < 1e-6)
    } finally { linear.dispose(); eased.dispose() }
})

test('an emitter draws its newest particles first and applies the tint alpha, as TodParticleEmitter', () => {
    // One particle per tick, fading over its life, so age shows in alpha.
    const definition = parseParticle({ schemaVersion: 3, id: 'pvz:trail', emitters: [{
        sprite: 'pvz:star', systemDuration: track(100), particleDuration: track(100), spawnRate: track(100),
        particleAlpha: { nodes: [{ time: 0, low: 1, high: 1 }, { time: 1, low: 0, high: 0 }] },
    }] })
    const particles = new KernelParticles(packParticleEmitters(definition.emitters), 1, 1)
    try {
        particles.step(20)
        const alphas = render(particles).map(particle => particle.alpha)
        assert.ok(alphas.length > 2)
        assert.deepEqual(alphas, [...alphas].sort((a, b) => b - a), 'newest (most opaque) first')
        const faded = render(particles, [255, 255, 255, 128]).map(particle => particle.alpha)
        faded.forEach((alpha, index) => assert.ok(Math.abs(alpha - alphas[index] * 128 / 255) <= 1))
    } finally { particles.dispose() }
})

test('a particle turns by its spin as PvzpScaleRotateTransformMatrix turns it on the Y-down screen: aligned ones point out of their circle', () => {
    // PARTICLE_MIND_CONTROL: spaced evenly round a circle, each turned the way it flies and half round more, so its
    // image lies along the ray it flies out on (TodParticle's AlignLaunchSpin). Turned the other way, the ones between
    // the axes lie across their rays and the ring looks square.
    const definition = parseParticle({ schemaVersion: 3, id: 'test:ring', emitters: [{
        sprite: 'pvz:star', emitterType: 'circleevenspacing', emitterRadius: track(30), launchSpeed: track(100),
        spawnMinActive: track(8), particleDuration: track(40), alignLaunchSpin: true, particleSpinAngle: track(180),
    }] })
    const particles = new KernelParticles(packParticleEmitters(definition.emitters), 1, 1)
    try {
        particles.step(1)
        const STRIDE = 9, count = particles.counts[0]
        assert.equal(count, 8)
        const positions = new Float32Array(count * 4 * STRIDE), vertices = new Float32Array(count * 4 * STRIDE)
        const geometry = new Float64Array(Array.from({ length: 64 }, () => [0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 1, 1]).flat())
        particles.write(0, geometry, new Float64Array([255, 255, 255, 255, 1, 0, 0, 1 / 255, STRIDE, count, 0, 0]), positions, vertices)
        for (let quad = 0; quad < count; quad++) {
            // The first corner is where the particle is (its image's bottom left); the third is a step up its image.
            const corner = quad * 4 * STRIDE, x = positions[corner], y = positions[corner + 1]
            const up = [positions[corner + 2 * STRIDE] - x, positions[corner + 2 * STRIDE + 1] - y]
            const cross = x * up[1] - y * up[0], length = Math.hypot(x, y) * Math.hypot(up[0], up[1])
            assert.ok(Math.abs(cross) < length * 1e-3, `particle ${quad} at (${x.toFixed(1)}, ${y.toFixed(1)}) lies along (${up.map(v => v.toFixed(2))})`)
            // Its launch angle and 180 more: the image's bottom (m01, m11 on the Y-down screen) points in, its top out.
            assert.ok(x * up[0] + y * up[1] > 0, `particle ${quad}: the top of its image points out`)
        }
    } finally { particles.dispose() }
})

test('a clip cuts its share of the cel off the particle and draws the rest centered where the particle moved, as RenderParticle does', () => {
    // ZombieRise's arm: ClipTop hides its top. Half cut off a 10 by 20 cel, the rest is 10 high, centered 10 lower (the
    // unrounded clip, not half of it), its top edge showing the cel's middle.
    const definition = parseParticle({ schemaVersion: 3, id: 'test:clip', emitters: [{
        sprite: 'pvz:star', spawnMinActive: track(1), particleDuration: track(10), clipTop: track(0.5),
    }] })
    const particles = new KernelParticles(packParticleEmitters(definition.emitters), 1, 1)
    try {
        particles.step(1)
        const STRIDE = 9, positions = new Float32Array(4 * STRIDE), vertices = new Float32Array(4 * STRIDE)
        // Corners bottom left, bottom right, top left, top right; the image's top is the texture's v = 0.
        const geometry = new Float64Array([-5, 5, -10, 10, 0, 1, 1, 1, 0, 0, 1, 0])
        assert.equal(particles.write(0, geometry, new Float64Array([255, 255, 255, 255, 1, 0, 0, 1 / 255, STRIDE, 1, 10, 20]), positions, vertices), 1)
        const corners = [0, 1, 2, 3].map(corner => [positions[corner * STRIDE], positions[corner * STRIDE + 1], vertices[corner * STRIDE + 3], vertices[corner * STRIDE + 4]])
        assert.deepEqual(corners, [[-5, -15, 0, 1], [5, -15, 1, 1], [-5, -5, 0, 0.5], [5, -5, 1, 0.5]])
    } finally { particles.dispose() }
    assert.throws(() => parseParticle({ schemaVersion: 3, id: 'test:clip', emitters: [{ sprite: 'pvz:star', clipTop: track(1.5) }] }), /clipTop must be from 0 to 1/)
})
