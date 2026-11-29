import { Asset, assetManager, AudioClip, director, dynamicAtlasManager, ImageAsset, macro, JsonAsset, native, Prefab, Rect, resources, Size, SpriteFrame, sys, Texture2D, Vec2 } from 'cc'
import type { BitmapFontAssets } from '@/client/font/BitmapFontAssets'
import type { FontConfig } from '@/client/font/FontRenderer.d'
import { baseQualified } from '@/shared/mod'
import { ownedModError } from '@/shared/mod/ModHost'
import { fontAreaMaterial } from '@/client/font/FontAreaMaterial'
import { applySpriteDensity, getTextureDensity, setSpriteDensity } from './SpriteDensity'
import { decodePremultipliedPng } from './PremultipliedPng'
import { loadKernel } from '@/shared/kernel/index'
import { installedArchiveRoot, installedFilePath, readArchiveBlob, readArchiveFile, unpackArchive, type ArchiveFiles } from './InstalledArchives'
import { modManager, type ModManager } from './ModManager'
import { contentJson, relativeFile, parseContentArchive, type ContentArchive, type ModContent, type ResourceManifest, type ResourceSprite as PackSprite } from '@/shared/mod/content'

type PackManifest = { id: string } & ResourceManifest
interface LoadedPack {
    locale?: string
    files: ArchiveFiles
    manifest: PackManifest
    textures: Map<string, Promise<Texture2D>>
    sprites: Map<string, Promise<SpriteFrame>>
    fonts: Map<string, Promise<BitmapFontAssets>>
    assets: Map<string, Promise<Asset>>
    json: Map<string, unknown>
    urls: Map<string, string>
    runtimeRoot?: string
    premultiplied: Set<string>
}

/** The kinds of resource a pack registers (content.json `resources`). */
export type ResourceKind = keyof ResourceManifest
/** The resources that are JSON documents, read as such. */
export type JsonResourceKind = 'json' | 'reanim' | 'particles' | 'music'

type AssetType<T extends Asset> = new (...args: any[]) => T
let nativeRuntimeReady = false
let nativeRuntimeId = 0
const MAX_NATIVE_TEXTURE_LOADS = 4
let nativeTextureLoads = 0
const nativeTextureWaiters: (() => void)[] = []

function archiveFile(files: ArchiveFiles, file: string): Promise<Uint8Array> {
    relativeFile(file)
    // Installed native files are read from disk on each access; web media from the stored ZIP.
    return readArchiveFile(files, file)
}

function createPack(files: ArchiveFiles, id: string, content: ModContent, locale?: string): LoadedPack {
    const manifest: PackManifest = { id, ...content.resources }
    const premultiplied = new Set(Object.values(manifest.sprites).filter(sprite => sprite.alphaMode === 'premultiplied').map(sprite => sprite.file))
    return { locale, manifest, files, premultiplied, textures: new Map(), sprites: new Map(), fonts: new Map(), assets: new Map(), json: new Map(), urls: new Map() }
}

/** A JSON document of the pack, read once. */
function packJson(pack: LoadedPack, file: string): unknown {
    if (!pack.json.has(file)) pack.json.set(file, contentJson(pack.files, file))
    return pack.json.get(file)
}

async function fileUrl(pack: LoadedPack, file: string, mime: string): Promise<string> {
    const cached = pack.urls.get(file)
    if (cached) return cached
    let url = installedFilePath(pack.files, file)
    if (url) {
        pack.urls.set(file, url)
        return url
    }
    if (sys.isNative) {
        const bytes = await archiveFile(pack.files, file)
        pack.runtimeRoot ??= installedArchiveRoot('mod-resources', `${pack.manifest.id}-${++nativeRuntimeId}`)
        url = `${pack.runtimeRoot}/${file}`
        native.fileUtils.createDirectory(url.slice(0, url.lastIndexOf('/')))
        if (!native.fileUtils.writeDataToFile(bytes.slice().buffer, url)) throw new Error(`Failed to prepare Mod resource: ${file}`)
    } else {
        relativeFile(file)
        // Audio URLs stay alive for playback, seeking and the SFX pitch decoder until restart.
        url = URL.createObjectURL(await readArchiveBlob(pack.files, file, mime))
        const raced = pack.urls.get(file)
        if (raced) { URL.revokeObjectURL(url); return raced }
    }
    pack.urls.set(file, url)
    return url
}

async function remote<T extends Asset>(pack: LoadedPack, file: string, ext: string, mime: string): Promise<T> {
    const url = await fileUrl(pack, file, mime)
    return new Promise((resolve, reject) => assetManager.loadRemote<T>(url, { ext, reloadAsset: true },
        (error, asset) => error ? reject(error) : resolve(asset)))
}

/** Many mobile browsers cap WebGL textures at 4096 pixels; a larger image would sample as opaque black. */
function webTextureLimit(): number {
    return sys.isNative ? Infinity : director.root?.device.capabilities.maxTextureSize || Infinity
}

/** Halves premultiplied RGBA with a box filter (exact for premultiplied colors). */
function halveRgba({ width, height, rgba }: { width: number, height: number, rgba: Uint8Array }) {
    const w = Math.ceil(width / 2), h = Math.ceil(height / 2), out = new Uint8Array(w * h * 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const x1 = Math.min(x * 2 + 1, width - 1), y1 = Math.min(y * 2 + 1, height - 1)
        for (let c = 0; c < 4; c++) {
            const at = (px: number, py: number) => rgba[(py * width + px) * 4 + c]
            out[(y * w + x) * 4 + c] = (at(x * 2, y * 2) + at(x1, y * 2) + at(x * 2, y1) + at(x1, y1) + 2) >> 2
        }
    }
    return { width: w, height: h, rgba: out }
}

async function texture(pack: LoadedPack, file: string, scale = 1): Promise<Texture2D> {
    const cached = pack.textures.get(file)
    if (cached) return cached
    const pending = (async () => {
        const isNative = sys.isNative
        if (isNative) {
            if (nativeTextureLoads >= MAX_NATIVE_TEXTURE_LOADS) await new Promise<void>(resolve => nativeTextureWaiters.push(resolve))
            else nativeTextureLoads++
        }
        let image: ImageAsset | undefined
        try {
            // The web may still be compiling the kernel, which sands every image as the original does when it loads one.
            const api = await loadKernel()
            let decoded = pack.premultiplied.has(file) ? decodePremultipliedPng(await archiveFile(pack.files, file), api) : undefined
            if (!decoded) image = await remote<ImageAsset>(pack, file, '.png', 'image/png')
            const result = new Texture2D()
            // Images past the GPU's size limit are halved until they fit, at a lower density.
            const limit = webTextureLimit(), source = decoded ?? image!
            let reduction = 1
            while (Math.max(source.width, source.height) / reduction > limit) reduction *= 2
            if (decoded) {
                for (let step = 1; step < reduction; step *= 2) decoded = halveRgba(decoded)
                result.reset({ width: decoded.width, height: decoded.height, format: Texture2D.PixelFormat.RGBA8888 })
                result.uploadData(decoded.rgba)
            } else if (!isNative) {
                // Every build keeps only the GPU copy. The web uploads pixels, so the texture holds no decoded image.
                const canvas = document.createElement('canvas')
                canvas.width = Math.ceil(image!.width / reduction)
                canvas.height = Math.ceil(image!.height / reduction)
                const context = canvas.getContext('2d')!
                context.drawImage(image!.data as CanvasImageSource, 0, 0, canvas.width, canvas.height)
                const data = context.getImageData(0, 0, canvas.width, canvas.height).data
                const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
                // A canvas keeps no color under a transparent texel, whatever the file had there.
                api.sandAlphaEdges(rgba, canvas.width, canvas.height)
                result.reset({ width: canvas.width, height: canvas.height, format: Texture2D.PixelFormat.RGBA8888 })
                result.uploadData(rgba)
            } else {
                // Native keeps the decoded pixels behind the image element, where the kernel sands them.
                api.sandAlphaEdges((image!.data as unknown as { _data: object })._data, image!.width, image!.height)
                result.image = image!
            }
            result.setWrapMode(Texture2D.WrapMode.CLAMP_TO_EDGE, Texture2D.WrapMode.CLAMP_TO_EDGE)
            result.setFilters(Texture2D.Filter.LINEAR, Texture2D.Filter.LINEAR)
            setSpriteDensity(result, scale / reduction)
            return result
        } finally {
            // Remote images have no Cocos dependency edge, so automatic image cleanup misses them.
            if (image) assetManager.releaseAsset(image)
            if (isNative) {
                // Each texture loads once; drop bytes held in memory (installed files are read on demand).
                if (image) delete pack.files[file]
                const next = nativeTextureWaiters.shift()
                if (next) next()
                else nativeTextureLoads--
            }
        }
    })().catch(error => { pack.textures.delete(file); throw error })
    pack.textures.set(file, pending)
    return pending
}

/** All archive resources share decoding and caches; installation belongs to ModManager. */
export class ModResources {
    private base?: LoadedPack
    private baseArchive?: ContentArchive
    private active: LoadedPack[] = []
    private baseInitialization?: Promise<void>
    private initialization?: Promise<void>

    constructor(private readonly loadBase?: () => Promise<Uint8Array>, private readonly manager: ModManager = modManager) {}

    private readyBase(): Promise<void> {
        return this.baseInitialization ??= (async () => {
            macro.CLEANUP_IMAGE_CACHE = false
            // CPU images are released once uploaded; atlas packing would copy freed data.
            dynamicAtlasManager.enabled = false
            if (sys.isNative && !nativeRuntimeReady) {
                native.fileUtils.removeDirectory(installedArchiveRoot('mod-resources', ''))
                nativeRuntimeReady = true
            }
            if (this.loadBase) {
                this.baseArchive = parseContentArchive(unpackArchive(await this.loadBase(), 'manifest.json'))
                this.base = createPack(this.baseArchive.files, this.baseArchive.manifest.id, this.baseArchive.content, this.baseArchive.manifest.locale)
            }
        })()
    }

    ready(): Promise<void> {
        return this.initialization ??= (async () => {
            await this.readyBase()
            this.active = (await this.manager.ready()).map(mod => createPack(mod.files, mod.manifest.id, mod.content, mod.manifest.locale))
        })()
    }

    /** Bootstrap artwork from the base archive alone, before pending Mod changes are applied (the PopCap logo). */
    async baseSprite(id: string): Promise<SpriteFrame> {
        await this.readyBase()
        const pack = this.find('sprites', id, undefined, true)
        if (!pack) throw new Error(`Sprite is not installed: ${id}`)
        return this.spriteFrom(pack, baseQualified(id))
    }

    async baseContent(): Promise<ContentArchive> {
        await this.readyBase()
        if (!this.baseArchive) throw new Error('Base content is not loaded')
        return this.baseArchive
    }

    /** Loads every resource of every running pack, for the loading screen. */
    async preload(onProgress: (progress: number) => void): Promise<void> {
        await this.ready()
        const tasks = this.running().flatMap(pack => [
            ...Object.entries(pack.manifest.sprites).flatMap(([id, entry]) =>
                (entry.animations ?? [undefined]).map(animation => () => this.sprite(id, animation))),
            ...Object.keys(pack.manifest.fonts).map(id => () => this.font(id)),
            ...Object.keys(pack.manifest.audio).map(id => () => this.audio(id)),
            ...(['json', 'reanim', 'particles', 'music'] as const).flatMap(kind => Object.keys(pack.manifest[kind]).map(id => () => this.json(kind, id))),
            ...Object.keys(pack.manifest.prefabs).map(id => () => this.prefab(id)),
        ])
        let completed = 0
        await Promise.all(tasks.map(async load => { await load(); onProgress(++completed / tasks.length) }))
        onProgress(1)
    }

    /** Raw Mod paths use the same decoder, caches and native upload limits as registered IDs. */
    async file<T extends Asset>(owner: string, file: string, type: AssetType<T>): Promise<T> {
        await this.ready()
        const pack = this.base?.manifest.id === owner ? this.base : this.active.find(entry => entry.manifest.id === owner)
        if (!pack) throw new Error(`Mod resources are unavailable: ${owner}`)
        relativeFile(file)
        const assetType: AssetType<Asset> = type
        const scale = Object.values(pack.manifest.sprites).find(entry => entry.file === file)?.scale ?? 1
        if (assetType === SpriteFrame) {
            const image = await texture(pack, file, scale)
            const density = getTextureDensity(image)
            const asset: Asset = await this.spriteFrom(pack, `file:${file}`, { file, width: image.width / density, height: image.height / density, scale })
            return asset as T
        }
        if (assetType === Texture2D) { const asset: Asset = await texture(pack, file, scale); return asset as T }
        return this.fileAsset(pack, file, type)
    }

    /** The text language: the last running Mod's manifest locale, else the base's. */
    async locale(): Promise<string> {
        await this.ready()
        return this.running().reverse().find(pack => pack.locale)?.locale ?? 'en-US'
    }

    /** Every running layer of a JSON resource, base first and the highest-priority Mod last, for tables merged by key. */
    async jsonLayers(id: string): Promise<{ owner: string, json: unknown }[]> {
        await this.ready()
        const qualified = baseQualified(id)
        return this.running().filter(pack => pack.manifest.json[qualified])
            .map(pack => ({ owner: pack.manifest.id, json: this.readJson(pack, pack.manifest.json[qualified]) }))
    }

    /** The IDs of a kind of resource that any running pack registers. */
    async ids(kind: ResourceKind): Promise<string[]> {
        await this.ready()
        return [...new Set(this.running().flatMap(pack => Object.keys(pack.manifest[kind])))]
    }

    /**
     * A sprite: the highest-priority running pack's that has it, for `animation` when the pack's entry is limited to some
     * animations (an HD or text pack redrawing a picture only where those draw it).
     */
    async sprite(id: string, animation?: string): Promise<SpriteFrame> {
        await this.ready()
        const pack = this.find('sprites', id, animation)
        if (!pack) throw new Error(`Sprite is not installed: ${id}`)
        return this.spriteFrom(pack, baseQualified(id))
    }

    /**
     * A sprite's pixels for an effect that reads them itself (the pool's caustics): its PNG as the kernel decodes it,
     * RGBA row by row from the top, premultiplied (an opaque picture's as they are), and its density (`scale`).
     */
    async spritePixels(id: string): Promise<{ width: number, height: number, rgba: Uint8Array, scale: number }> {
        await this.ready()
        const pack = this.find('sprites', id)
        if (!pack) throw new Error(`Sprite is not installed: ${id}`)
        const entry = pack.manifest.sprites[baseQualified(id)]
        try {
            return { ...decodePremultipliedPng(await archiveFile(pack.files, entry.file), await loadKernel()), scale: entry.scale ?? 1 }
        } catch (error) { throw this.resourceError(pack, error) }
    }

    /** A sprite's image file for the platform to read itself (mouse cursors): a file path on native, a Blob URL on the web. */
    async spriteUrl(id: string): Promise<{ url: string, scale: number } | undefined> {
        await this.ready()
        const pack = this.find('sprites', id)
        if (!pack) return undefined
        const entry = pack.manifest.sprites[baseQualified(id)]
        return { url: await fileUrl(pack, entry.file, 'image/png'), scale: entry.scale ?? 1 }
    }

    /** A sound or a music stem, or nothing when no running pack has it (a game without that sound plays none). */
    async audio(id: string): Promise<AudioClip | undefined> {
        await this.ready()
        const pack = this.find('audio', id)
        return pack && this.fileAsset(pack, pack.manifest.audio[baseQualified(id)], AudioClip)
    }

    /** A tracker module's file, or nothing when no running pack has it. */
    async tracker(id: string): Promise<Uint8Array | undefined> {
        await this.ready()
        const pack = this.find('tracker', id)
        if (!pack) return undefined
        try {
            return await archiveFile(pack.files, pack.manifest.tracker[baseQualified(id)])
        } catch (error) { throw this.resourceError(pack, error) }
    }

    /** A JSON resource of `kind` as its document, or nothing when no running pack has it. */
    json(kind: JsonResourceKind, id: string): Promise<unknown>
    json<T>(kind: JsonResourceKind, id: string, parse: (json: unknown) => T): Promise<T | undefined>
    async json(kind: JsonResourceKind, id: string, parse?: (json: unknown) => unknown): Promise<unknown> {
        await this.ready()
        const pack = this.find(kind, id)
        return pack && this.readJson(pack, pack.manifest[kind][baseQualified(id)], parse)
    }

    private readJson(pack: LoadedPack, file: string, parse?: (json: unknown) => unknown): unknown {
        try {
            const json = packJson(pack, file)
            return parse ? parse(json) : json
        } catch (error) { throw this.resourceError(pack, error) }
    }

    private resourceError(pack: LoadedPack, error: unknown): unknown {
        return pack === this.base ? error : ownedModError(pack.manifest.id, error)
    }

    /** A prefab: the base's are the engine's own imports, which keep their compiled scripts and bindings. */
    async prefab(id: string): Promise<Prefab> {
        await this.ready()
        const pack = this.find('prefabs', id)
        if (!pack) throw new Error(`Prefab is not installed: ${id}`)
        const file = pack.manifest.prefabs[baseQualified(id)]
        if (pack !== this.base) return this.fileAsset(pack, file, Prefab)
        const path = file.replace(/^assets\/prefabs\//, '').replace(/\.prefab$/i, '')
        return new Promise((resolve, reject) => resources.load(path, Prefab, (error, asset) => error ? reject(error) : resolve(asset)))
    }

    async font(id: string, baseOnly = false): Promise<BitmapFontAssets> {
        if (baseOnly) await this.readyBase()
        else await this.ready()
        const pack = this.find('fonts', id, undefined, baseOnly)
        if (!pack) throw new Error(`Font is not installed: ${id}`)
        const qualified = baseQualified(id)
        const cached = pack.fonts.get(qualified)
        if (cached) return cached
        const file = pack.manifest.fonts[qualified]
        const pending = (async () => {
            const config = new JsonAsset()
            config.json = contentJson(pack.files, file)
            const data = config.json as FontConfig
            if (!Array.isArray(data.layers) || !data.layers.length) throw new Error(`Invalid Mod font: ${id}`)
            const directory = file.slice(0, file.lastIndexOf('/') + 1)
            const textures = await Promise.all(data.layers.map(layer => {
                relativeFile(layer.image)
                return texture(pack, `${directory}${layer.image}.png`)
            }))
            if (pack !== this.base) return { config, textures }
            // Linear minification preserves one-pixel strokes when the window shrinks; seed packet costs draw these atlases directly.
            for (const atlas of textures) atlas.setFilters(Texture2D.Filter.LINEAR, Texture2D.Filter.NEAREST)
            // Pixel fonts such as Pix118Bold need area sampling to keep even strokes at non-integer scales.
            return { config, textures, materials: await Promise.all(textures.map(fontAreaMaterial)) }
        })().catch(error => { pack.fonts.delete(qualified); throw this.resourceError(pack, error) })
        pack.fonts.set(qualified, pending)
        return pending
    }

    /** The base, then the running Mods in priority order (a Mod that failed to load is not running). */
    private running(): LoadedPack[] {
        return [...(this.base ? [this.base] : []), ...this.active.filter(pack => !this.manager.failures.has(pack.manifest.id))]
    }

    private fileAsset<T extends Asset>(pack: LoadedPack, file: string, type: AssetType<T>): Promise<T> {
        const key = `${file}:${type.name}`
        const cached = pack.assets.get(key)
        if (cached) return cached as Promise<T>
        const assetType: AssetType<Asset> = type
        const pending: Promise<Asset> = (async () => {
            if (assetType === AudioClip) {
                const ext = file.slice(file.lastIndexOf('.')).toLowerCase()
                return remote<AudioClip>(pack, file, ext, ext === '.mp3' ? 'audio/mpeg' : 'audio/wav')
            }
            return remote<T>(pack, file, file.slice(file.lastIndexOf('.')), 'application/octet-stream')
        })().catch(error => { pack.assets.delete(key); throw this.resourceError(pack, error) })
        pack.assets.set(key, pending)
        return pending as Promise<T>
    }

    /**
     * The highest-priority running pack that registers `id` (one without a namespace is the base's, `pvz:`): the last
     * Mod first, the base last; `baseOnly`, the base alone.
     */
    private find(kind: ResourceKind, id: string, animation?: string, baseOnly = false): LoadedPack | undefined {
        const qualified = baseQualified(id)
        return [...(baseOnly ? [] : this.active)].reverse().concat(this.base ? [this.base] : []).find(pack => {
            if (pack !== this.base && this.manager.failures.has(pack.manifest.id)) return false
            const entry = pack.manifest[kind][qualified]
            if (!entry) return false
            if (kind !== 'sprites') return true
            const scopes = (entry as PackSprite).animations
            return !scopes || (animation !== undefined && scopes.includes(animation))
        })
    }

    private spriteFrom(pack: LoadedPack, id: string, entry = pack.manifest.sprites[id]): Promise<SpriteFrame> {
        const cached = pack.sprites.get(id)
        if (cached) return cached
        const pending = texture(pack, entry.file, entry.scale ?? 1).then(texture => {
            // A texture halved to fit the GPU keeps its logical size through its density.
            const density = getTextureDensity(texture)
            if (Math.round(texture.width / density) !== entry.width || Math.round(texture.height / density) !== entry.height) {
                throw new Error(`Mod sprite dimensions do not match: ${id}`)
            }
            const [x, y, width, height] = entry.rect ?? [0, 0, entry.width, entry.height]
            const [left, top, right, bottom] = entry.borders ?? [0, 0, 0, 0]
            const frame = new SpriteFrame()
            frame.reset({ texture, rect: new Rect(x, y, width, height), originalSize: new Size(entry.width, entry.height),
                offset: new Vec2(...(entry.offset ?? [0, 0])), borderLeft: left, borderTop: top, borderRight: right, borderBottom: bottom })
            applySpriteDensity(frame)
            if (pack.premultiplied.has(entry.file)) frame.packable = false
            return frame
        }).catch(error => { pack.sprites.delete(id); throw this.resourceError(pack, error) })
        pack.sprites.set(id, pending)
        return pending
    }
}

async function loadBaseArchive(): Promise<Uint8Array> {
    assetManager.downloader.register('.zip', (url, options, done) => {
        if (sys.isNative) {
            const bytes = native.fileUtils.getDataFromFile(url)
            done(bytes ? null : new Error(`Missing base archive: ${url}`), bytes)
        } else assetManager.downloader.downloadFile(url, { ...options, xhrResponseType: 'arraybuffer' }, options.onFileProgress, done)
    })
    assetManager.parser.register('.zip', (data, _options, done) => done(null, data))
    const asset = await new Promise<Asset>((resolve, reject) => {
        resources.load('base', Asset, (error, asset) => error ? reject(error) : resolve(asset))
    })
    try {
        const data = (sys.isNative ? native.fileUtils.getDataFromFile(asset.nativeUrl) : asset.nativeAsset) as ArrayBuffer | Uint8Array
        if (!data) throw new Error(`Missing base archive: ${asset.nativeUrl}`)
        return (data instanceof Uint8Array ? data : new Uint8Array(data)).slice()
    } finally { assetManager.releaseAsset(asset) }
}

export const modResources = new ModResources(loadBaseArchive)
