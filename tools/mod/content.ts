import { dirname, isAbsolute, join, resolve } from 'node:path'
import { readFileSync } from 'node:fs'

export interface SourceContent {
    resources: Record<string, Record<string, any>>
    gameplay?: any
    presentation?: any
}

/** Every package uses content.json to index definition tables and resource mappings. */
export function readModContent(file: string, sourceFiles = new Set<string>()): SourceContent {
    const { gameplay, presentation, resources = {} } = JSON.parse(readFileSync(file, 'utf8'))
    const content: SourceContent = { resources }
    for (const [kind, tables] of Object.entries({ gameplay, presentation })) {
        if (tables !== undefined) content[kind as 'gameplay' | 'presentation'] = readTables(file, tables, sourceFiles)
    }
    return content
}

function readTables(file: string, tables: unknown, sourceFiles: Set<string>): Record<string, any> {
    if (!tables || typeof tables !== 'object' || Array.isArray(tables)) throw new Error(`Invalid tables index: ${file}`)
    const resolved: Record<string, any> = {}
    for (const [kind, path] of Object.entries(tables)) {
        if (typeof path !== 'string' || isAbsolute(path) || path.split(/[\\/]/).includes('..')) throw new Error(`Invalid table path: ${path}`)
        const input = resolve(dirname(file), path)
        resolved[kind] = JSON.parse(readFileSync(input, 'utf8'))
        sourceFiles.add(input)
    }
    return resolved
}

export function readBaseContent(directory = 'mods/pvz-base') {
    return readModContent(join(directory, 'content.json'))
}

/** A package's tables as a process has read them, by its directory: the files are read once, and each caller gets a copy. */
const sources = new Map<string, SourceContent>()

function readSource(directory: string): SourceContent {
    let content = sources.get(directory)
    if (!content) sources.set(directory, content = readBaseContent(directory))
    return content
}

/** Headless tools and tests read the same authoring files as the pack builder: the definitions or the levels, a copy of its own. */
export function readGameplaySource(name: 'definitions' | 'levels', directory = 'mods/pvz-base/gameplay'): any {
    const { settings, levels, ...definitions } = readSource(dirname(directory)).gameplay
    return structuredClone(name === 'definitions' ? { ...settings, ...definitions } : { schemaVersion: settings.schemaVersion, levels })
}

export function readPresentationSource(directory = 'mods/pvz-base/presentation'): any {
    return structuredClone(readSource(dirname(directory)).presentation)
}
