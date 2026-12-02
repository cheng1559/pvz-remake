import { type GameplayDefinitions, type GameplayLevels, ZOMBIE_CLIPS } from '@/shared/content/gameplay'
import { plantKindPhases } from '@/shared/content/plantKinds'
import type { PresentationDefinitions } from '@/shared/content/presentation'

/** A registry of views (EntityViewRegistry): whether it draws a type, by the kind its presentation names. */
interface Views { draws(presentation: PresentationDefinitions, typeId: string): boolean }

/**
 * A zombie drawn without these still stands, falls and swims: its first way, with its plain death, and on its walk
 * (ZombieView's fallbacks), as a Mod's zombie that takes the plain zombie's animation may be.
 */
const SPARED: readonly string[] = [ZOMBIE_CLIPS.standing2, ZOMBIE_CLIPS.superLongDeath, ZOMBIE_CLIPS.swim, ZOMBIE_CLIPS.waterDeath]

/**
 * Everything the gameplay defines can be drawn: each plant, zombie, projectile and item has a presentation whose view
 * is installed, and a plant's or a zombie's has the pictures of every clip its animation plays (the mower's driver too,
 * for a zombie), and a plant is drawn only in phases of its kind; each tool has its bank and picture (`tools`); each
 * level's award has its picture (`awards`, with its pages for a note), or for a seed its plant's.
 * Checked as content is put together, so that a Mod missing some fails to load, not a level to draw.
 */
export function assertPresented(content: { definitions: Pick<GameplayDefinitions, 'plants' | 'zombies' | 'projectiles' | 'items' | 'tools'>, levels: GameplayLevels },
    presentation: PresentationDefinitions, views: { plants: Views, zombies: Views, projectiles: Views, gridItems: Views, items: Views }): void {
    const { definitions, levels } = content
    const pictures = (id: string, clips: readonly string[]) => {
        const drawn = (presentation.plants[id] ?? presentation.zombies[id])?.clips as Record<string, unknown> | undefined
        for (const clip of clips) if (!drawn?.[clip]) throw new Error(`${id} is missing ${clip} animation`)
    }
    for (const [id, plant] of Object.entries(definitions.plants)) {
        const definition = presentation.plants[id]
        if (!definition || !views.plants.draws(presentation, id)) throw new Error(`Plant presentation is not installed: ${id}`)
        if (plant.animation) pictures(id, Object.keys(plant.animation.clips))
        // What it is drawn in a phase of (its packet's picture, its shadow) is a phase of its kind (PLANT_KIND_PHASES; a Mod's
        // kind names its own).
        const phases = plantKindPhases(plant.kind)
        for (const phase of [...definition.packet?.phase ? [definition.packet.phase] : [], ...Object.keys(definition.shadow?.phases ?? {})]) {
            if (phases && !phases.includes(phase)) throw new Error(`${id} is drawn in a phase its kind does not have: ${phase}`)
        }
        for (const [layer, clip] of Object.entries(definition.packet?.layers ?? {})) {
            if (!plant.animation?.clips[clip] || !Object.hasOwn(plant.animation.layers, layer)) throw new Error(`${id} is pictured on a layer or clip its animation does not have: ${layer}, ${clip}`)
        }
    }
    for (const [id, zombie] of Object.entries(definitions.zombies)) {
        const definition = presentation.zombies[id]
        if (!definition || !views.zombies.draws(presentation, id)) throw new Error(`Zombie presentation is not installed: ${id}`)
        pictures(id, [...Object.keys(zombie.animation.clips).filter(clip => !SPARED.includes(clip)), ZOMBIE_CLIPS.mowered])
    }
    for (const id of Object.keys(definitions.projectiles)) {
        if (!presentation.projectiles[id] || !views.projectiles.draws(presentation, id)) throw new Error(`Projectile presentation is not installed: ${id}`)
    }
    for (const id of Object.keys(presentation.gridItems)) {
        if (!views.gridItems.draws(presentation, id)) throw new Error(`Grid item presentation is not installed: ${id}`)
    }
    for (const id of Object.keys(definitions.items)) {
        if (!presentation.items[id] || !views.items.draws(presentation, id)) throw new Error(`Item presentation is not installed: ${id}`)
    }
    for (const id of Object.keys(definitions.tools)) {
        if (!presentation.tools[id]) throw new Error(`Tool presentation is not installed: ${id}`)
    }
    // AwardView draws a seed's packet by its plant, any other award by its picture; the award screen a note by its pages.
    for (const [levelId, { award }] of Object.entries(levels.levels)) {
        const drawn = award.kind === 'seed' ? presentation.plants[award.id] : presentation.awards?.[award.id]
        if (!drawn || award.kind === 'note' && !presentation.awards?.[award.id]?.pageImages) {
            throw new Error(`Award presentation is not installed: ${award.id} (${levelId})`)
        }
    }
}
