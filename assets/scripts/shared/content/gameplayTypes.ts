import type { ChallengePageId } from '@/shared/menu'
import type { JsonObject, Team } from '@/shared/protocol'
import type { PlantPhase } from './plantKinds'
import type { ZombieState } from './zombieStates'

/** The gameplay definitions' types (GameplayDefinitions, GameplayLevels), and the fixed names and places they share. */

/** Board pixel where collected sun flies to: the sun counter in the original 800-wide layout. */
export const SUN_BANK_TARGET = { x: 15, y: 0 } as const
/** Board pixel where collected money flies to: the coin bank at the bottom left. */
export const COIN_BANK_TARGET = { x: 39, y: 558 } as const
/** Board pixel where a collected unlock flies to (Coin::UpdateCollected's for a present with advice). */
export const UNLOCK_TARGET = { x: 35, y: 487 } as const
/** Coin::UpdateCollected: a collected item goes this part of the way left to where it flies each tick. */
export const COLLECT_STEP = 1 / 21

/** The sun that falls on `level` at the time of day `time`: the level's own, or none when it says null, or the time's. */
export function levelSkySun(level: Pick<LevelDefinition, 'skySun'>, time: Pick<BoardTime, 'skySun'>): string | undefined {
    return level.skySun === undefined ? time.skySun : level.skySun ?? undefined
}

/** Coin::UpdateCollected: where a collected item flies, money to the coin bank, an unlock to its place and the rest to the sun counter. */
export function collectTarget(item: Pick<ItemDefinition, 'kind'> | undefined): { readonly x: number, readonly y: number } {
    return item?.kind === 'money' ? COIN_BANK_TARGET : item?.kind === 'unlock' ? UNLOCK_TARGET : SUN_BANK_TARGET
}

/**
 * SeedChooserScreen's grid, the original's plant seed types: 0-39 in five rows, and the upgrade plants 40-47 in a sixth
 * once the chooser has seven rows (SeedChooserScreen::Has7Rows). 48 is the Imitater's, drawn on its own button. A page
 * of any group (seedGroups) has as many places.
 */
export const CHOOSER_PLACES = 48

/** The places in the chooser's usual five rows. */
export const FIVE_ROW_PLACES = 40

export interface GameplayDefinitions {
    schemaVersion: 2
    /** Board::AddSun and PlayerInfo::AddCoins cap the sun at 9990 and the coins at 99999 (shown as $999,990). */
    economy: { maxSun: number; maxMoney: number }
    boards: Record<string, BoardDefinition>
    seeds: Record<string, SeedDefinition>
    plants: Record<string, PlantDefinition>
    zombies: Record<string, ZombieDefinition>
    projectiles: Record<string, ProjectileDefinition>
    items: Record<string, ItemDefinition>
    /** The achievements, in their screen order (base first, then each Mod's). */
    achievements: Record<string, AchievementDefinition>
    /** Board::GetNumSeedsInBank: `baseSlots` plus one per seed-slot upgrade, at most `maxSlots` (SEEDBANK_MAX). */
    /**
     * `startingSeeds` are every player's without being awarded or bought (the Peashooter: LawnApp::HasSeedType with
     * GetAwardSeedForLevel(1) = 1); the profile records the rest.
     */
    seedBank: { baseSlots: number; maxSlots: number; startingSeeds: string[] }
    /**
     * Board::PickZombieWaves for a flag wave: the zombie it brings on (ZOMBIE_FLAG, `pvz:flag`), which the street before
     * an adventure level leaves out (CutScene::PlaceStreetZombies), after up to `maxPlain` (8) of its `plain` zombies
     * (ZOMBIE_NORMAL), which every adventure level's pool has.
     */
    flagWave: { zombie: string; plain: string; maxPlain: number }
    /**
     * LawnMower::LawnMowerInitialize: the mower of a pool row (a projectile that mows: the pool cleaner) in place of the
     * level's `lawnMower`, once the player has bought the store's `item`. None when left out.
     */
    poolMower?: { id: string; item: string }
    /**
     * Board::PlaceRake: the store's item (STORE_ITEM_RAKE) of which a player with one left has a rake laid on each level
     * zombies walk into, using one up. None is laid when left out.
     */
    rakeItem?: string
    /**
     * CutScene::PlaceStreetZombies: the zombie the street of a board with water always shows one of, whatever its
     * waves bring (ZOMBIE_DUCKY_TUBE, `pvz:ducky_tube`). None when left out.
     */
    poolPreview?: string
    /** The board's tools by ID (the shovel), for the levels that offer or award them. */
    tools: Record<string, ToolDefinition>
    /** The store's items by ID, the key of their purchase count in the profile; each stands on a place of a page. */
    store: Record<string, StoreItemDefinition>
    /** The store's pages, in their order (base first, then each Mod's): when each opens (StoreScreen::IsPageShown). */
    storePages: Record<string, StorePageDefinition>
    /**
     * The almanac's zombie windows by zombie ID, in their order. Its plant page is the chooser's grid
     * (AlmanacDialog::GetSeedPosition), so a plant needs no entry.
     */
    almanac: Record<string, AlmanacZombieEntry>
    /** The main Zen Garden: its grid, and the potted plant the store's `plant` purchase puts in its first free spot. */
    zenGarden: { columns: number; capacity: number; template: ZenGardenPlant }
}

/** What a tool does where it is used, by its kind (Board::MouseDownWithTool): the shovel digs up a plant. */
export const TOOL_KINDS = ['shovel'] as const
export type ToolKind = typeof TOOL_KINDS[number]
export interface ToolDefinition { kind: ToolKind }

/** The places of a store page (StoreScreen: two rows of four). */
export const STORE_PAGE_PLACES = 8

/** A page shows from adventure level `level` (1 when left out), or once the adventure is finished; `completed` only then. */
export interface StorePageDefinition { level?: number; completed?: true }

/**
 * How a purchase changes the profile: `set` stores `value`; `count` adds `amount`, `limit` at most; `stock` adds `amount`
 * to at least `minimum`, sold out above `limit`; `timestamp` stores when (Stinky); `plant` pots the Zen Garden's
 * template plant (once a day, while the garden has room); `seed` gives a seed the player then owns.
 */
export type StorePurchase = { kind: 'set'; value: number } | { kind: 'count'; amount: number; limit: number }
    | { kind: 'stock'; minimum: number; amount: number; limit: number } | { kind: 'timestamp' | 'plant' }
    | { kind: 'seed'; id: string }

/**
 * A store item (StoreScreen's StoreItem). `cost` or, by the number bought, `prices`; Dave's line `message` or `messages`
 * likewise; `level` and `completed` hide it as a page's do; `requires` shows it as coming soon until met.
 */
export interface StoreItemDefinition {
    page: string
    place: number
    cost?: number
    prices?: number[]
    message?: number
    messages?: number[]
    level?: number
    completed?: true
    purchase: StorePurchase
    requires?: { anyPurchases?: string[]; allPurchases?: string[]; minimumStored?: number; finishedAdventure?: true }
    /** `seedSlots`: it is the seed-slot upgrade, each one bought a slot more (seedBank); `tree`: the Tree of Wisdom. */
    effect?: 'seedSlots' | 'tree'
    unlockChallenge?: { index: number; value: number }
}

/**
 * A zombie's almanac window: its `place` on the page and gZombieDefs' mStartingLevel; `spawnedOnly` is
 * Board::IsZombieTypeSpawnedOnly; `afterAdventure` zombies only come once the adventure is finished (LawnApp::CanSpawnYetis).
 */
export interface AlmanacZombieEntry { place: number; startingLevel: number; spawnedOnly?: true; afterAdventure?: true }

/** A potted plant as the Zen Garden keeps it, without its spot (PottedPlant). */
export interface ZenGardenPlant {
    /** The potted plant's ID. */
    plant: string
    whichZenGarden: string
    facing: 'left' | 'right'
    lastWateredTime: number
    drawVariation: string
    plantAge: string
    timesFed: number
    feedingsPerGrow: number
    plantNeed: string
    lastNeedFulfilledTime: number
    lastFertilizedTime: number
    lastChocolateTime: number
}

export interface GameplayLevels {
    schemaVersion: 2
    levels: Record<string, LevelDefinition>
}

/** Where a level's mower waits, its left edge (LawnMower::LawnMowerInitialize). */
export const MOWER_READY_X = -21
/** Where the intro brings each row's mower on from, rolling it in to MOWER_READY_X (CutScene::UpdateIntro's CalcPosition). */
export const MOWER_INTRO_X = -80
/** The ticks a pool cleaner's suck lasts (LawnMower::MowZombie): its 24 frames of it, at 35 a second. */
export const POOL_CLEANER_SUCK_TICKS = 69

/**
 * A board: a lawn laid out once (a yard: the front yard; a pool's, a roof's), at the times of day it is played at
 * (`times`), as the original's backgrounds are a yard by day or by night (Board::StageIsNight, StageHasPool,
 * StageHasRoof). A level goes from one of its board's times to another (`/time`) with everything on it where it stands.
 */
export interface BoardDefinition {
    bounds: { left: number; right: number }
    rows: number
    columns: number
    origin: Point
    cell: { width: number; height: number }
    /** What each of its cells is as a level starts on it: all land when left out. */
    terrain: TerrainTable
    /** How a zombie comes up out of a grave on it (Zombie::UpdateZombieRiseFromGrave). */
    riseFromGrave: ZombieRise
    /** Its times of day by name (`day`, `night`): what of it changes with the time. */
    times: Record<string, BoardTime>
}

/**
 * What a cell is (Board::mGridSquareType). A row all of whose cells are water is a pool row (isPoolRow: PLANTROW_POOL), as
 * the pool's two are; the original has no other water.
 */
export const TERRAINS = ['water', 'land'] as const
export type Terrain = typeof TERRAINS[number]
/** What each cell is, by its row and then its column. */
export type TerrainTable = readonly (readonly Terrain[])[]

/** A board at a time of day (BoardDefinition.times). */
export interface BoardTime {
    /** Nocturnal plants sleep at a time that is not night. */
    night?: boolean
    /** Board::PickGraveRisingZombieType: the zombies that rise from graves at it, by weight, for a level that names none
     *  of its own (LevelDefinition.graveZombies). */
    graveZombies?: Array<{ id: string; weight: number }>
    /** The sun that falls from its sky (Board::UpdateSunSpawning), for a level that names none of its own; none at night. */
    skySun?: string
}

/**
 * `/time`'s change of time of day: the ticks the lawn takes to turn to the new time's (LevelState.timeChange). Not the
 * original, which never changes a level's time.
 */
export const TIME_CHANGE_TICKS = 100
/** The ticks the lawn has turned when the level goes on at the new time (changeTime): halfway. */
export const TIME_SWITCH_TICKS = TIME_CHANGE_TICKS / 2

interface SeedCommon {
    /**
     * Its place in its group (seedGroups), in reading order from 0, 8 columns and CHOOSER_PLACES a page; unique in the
     * group. The original seeds' is their place in the chooser's grid (SeedChooserScreen::GetSeedPositionInChooser), the
     * original's seed type, below CHOOSER_PLACES; a place with no seed stays empty.
     */
    position: number
    /** One of the base game's hidden cards (seedGroups), which only `/cheatseed` offers; a Mod's seeds are its own group. */
    hidden?: true
    sunCost: number
    cooldownTicks: number
    initialCooldownTicks?: number
}

/** A seed that plants the plant `id`. */
export interface PlantSeedDefinition extends SeedCommon {
    kind: 'plant'
    /** The plant it plants: the seed's own ID unless its definition names another. */
    id: string
    /** `grave`: only on a grave, like the Grave Buster (PLANTING_ONLY_ON_GRAVES). */
    placement: 'ground' | 'grave' | 'water'
    /**
     * Only on the ground, neither over water nor on a plant under it (a lily pad), where this advice is given instead (the
     * potato mine: Board::CanPlantAt's PLANTING_ONLY_ON_GROUND on a lily pad, PLANTING_NOT_ON_WATER without one; the
     * spikeweed: PLANTING_NEEDS_GROUND).
     */
    needsSoil?: string
    /** A `water` seed's: the advice given for a cell that is not water (Board::MouseDownWithPlant's PLANTING_ONLY_IN_POOL); none without. */
    needsWater?: string
    /**
     * An upgrade plant's (Plant::IsUpgrade): it goes only onto a plant `of` its own side, which it replaces
     * (Plant::IsUpgradableTo, Board::MouseDownWithPlant), and anywhere else is refused with `cellAdvice`
     * (PLANTING_NEEDS_UPGRADE). Its packet is taken up only while such a plant stands on the lawn
     * (Board::PlantingRequirementsMet), refused with `packetAdvice` and its tooltip warning `packetWarning`.
     */
    upgrade?: { of: string; cellAdvice: string; packetAdvice: string; packetWarning: string }
    /**
     * Challenge::UpdateConveyorBelt: a conveyor weighs it less the more of its plant are on the lawn and of it on the belt,
     * from its weight with none down to 1 with this many (the Lily Pad's 18); none without.
     */
    conveyorTaper?: number
}

/**
 * A seed that places the zombie `id` (the original's SEED_ZOMBIE_*, Challenge::IZombiePlaceZombie), usable on any level:
 * in any cell of an active row, whatever stands there, on the zombies' side unless its packet says otherwise.
 */
export interface ZombieSeedDefinition extends SeedCommon {
    kind: 'zombie'
    /** The zombie it places: the seed's own ID unless its definition names another. */
    id: string
    /**
     * Not in the original: only into a water cell (`water`: the snorkel zombie's), or onto its side's own ice (`ice`: the
     * bobsled team's, Board::IsIceAt); into any cell without.
     */
    placement?: 'water' | 'ice'
}

/**
 * A seed that puts down a thing of a cell (GRID_ITEM_SEEDS: a grave, a crater or a rake), which the original has no
 * seed for: in any cell of an active row that none of the things keeping it out is in, a rake on land alone. A grave
 * or a crater kills the plants in its cell as Grave Danger's graves come (Challenge::GraveDangerSpawnGraveAt); a rake
 * lies beside them. It is of its thing's side unless its packet says otherwise: a grave's zombies rise on the grave's
 * side, a crater's side only turns it round, and a rake hits the other side's zombies.
 */
export interface GridItemSeedDefinition extends SeedCommon {
    kind: 'gridItem'
    /** The thing it puts down (GridItemSnapshot's type): the seed's own ID unless its definition names another. */
    id: string
    /** How long what it puts down lasts, in ticks: a crater's, which needs it, and no other's. */
    ticks?: number
}

/** A seed, told apart by `kind`: a new kind is one more definition here, none of the others change. */
export type SeedDefinition = PlantSeedDefinition | ZombieSeedDefinition | GridItemSeedDefinition

export type SeedKind = SeedDefinition['kind']

/** Damages zombies whose body overlaps the circle, and destroys plants; `burn` chars zombies like the original ApplyBurn. */
export interface ExplosionDefinition {
    offset: Point
    radius: number
    rowRange: number
    damage: number
    burn: boolean
    /** DAMAGES_SUBMERGED: it reaches a zombie under water (Zombie.submerged), as a burning one does anyway (the potato mine's). */
    submerged?: true
}

/** A stretch of a row that burns (a jalapeno's fire): from `left` to `right` on the board, as far as it goes where it has none. */
export type FireStrip = { row: number; left?: number; right?: number }

/**
 * Plant::IceZombies and Zombie::HitIceTrap: every plant and zombie hostile to the plant is frozen where it is, for
 * `ticks`, or `coldTicks` if it was chilled or frozen already, one in water for `waterTicks` either way (as on land when
 * left out), chilled for `chillTicks` (or what it had left, if longer) and takes `damage` (through a zombie's
 * shield); the board keeps the side frozen for `boardTicks` (Board::mIceTrapCounter).
 */
export interface FreezeDefinition {
    ticks: { min: number; max: number }
    coldTicks: { min: number; max: number }
    waterTicks?: number
    chillTicks: number
    damage: number
    boardTicks: number
}

export interface PlantTargeting {
    eatingExtraRange: number
    /**
     * The key zombies know this targeting by: how much shorter it reaches for their kind, and whether it passes over their
     * kind now (Zombie.targetingInset and evades in server/zombies/Zombie.ts: a pole vaulter's).
     */
    insetKey?: string
    /**
     * Not in the original, whose plants never face each other: against hostile plants, the attack rect and the blast
     * sit this much further forward (the potato mine's half cell).
     */
    plantReach?: number
    /** Zombie::EffectedByDamage's DAMAGES_SUBMERGED: it finds a zombie under water too (Zombie.submerged: a snorkel zombie swimming). */
    submerged?: true
}

/**
 * A Mod kind's definition field, named by a qualified ID of the Mod's namespace (`example:regeneration`): a JSON object
 * that the kinds taking it (their `config`) check (their `validate`), as the base's kinds do their own fields.
 */
export type ModField = `${string}:${string}`

/** At most one ability; a plant without one only blocks, like the wall-nut. */
export interface PlantDefinition {
    /** A Mod kind's own fields (ModField). */
    [field: ModField]: JsonObject | undefined
    /**
     * Its kind, the server's class of it and the client's view of it (`plant` when omitted; PLANT_KIND_STATES): the
     * base's `shooter`, `scaredyshroom`, `producer`, `sunshroom`, `fuse`, `jalapeno`, `potatomine`, `chomper`, `squash`, `tanglekelp`, `spikeweed`,
     * `torchwood`, `gravebuster`, `hypnoshroom`, `wallnut` and `bowlingnut`, or a Mod's. Its own fields (`shooter`, `producer`, `fuse`, ...) go
     * with the kind that takes them.
     */
    kind?: string
    occupiesCell?: boolean
    plantingOffset?: { min: Point; max: Point }
    /** Mushrooms: asleep, doing nothing, at a time of day that is not night. */
    nocturnal?: boolean
    /**
     * Kept from the cold: no snow pea or ice-shroom chills it, so none freezes it either (the torchwood). Its kind keeps
     * it so at times of its own (Plant.keptFromCold). See server/combat/cold.ts.
     */
    unchillable?: true
    /**
     * Kept from an ice-shroom's ice: it is only chilled, not frozen nor hurt (the cherry bomb, the ice-shroom and the
     * jalapeno, the bowled nuts, the grave buster). Its kind keeps it so at times of its own (Plant.keptFromIce: a potato
     * mine rising, a squash that has found something, a tangle kelp that has grabbed a zombie).
     */
    unfreezable?: true
    /** Projectile::FindCollisionTargetPlant: so low that projectiles fly over it (the puff-shroom, the potato mine). */
    low?: boolean
    /**
     * Board::GetPlantsOnLawn: a plant under another one in its cell (the lily pad, mUnderPlant), which a plant of the cell's
     * own (mNormalPlant) goes onto; any other plant is one of those. See shared/content/planting.ts.
     */
    layer?: 'under'
    /**
     * Zombie::EatPlant: zombies chew it without hurting it for its first ticks in play, awake (the lily pad's
     * STATE_LILYPAD_INVULNERABLE, Plant::mStateCountdown 100).
     */
    inedibleTicks?: number
    maxHealth: number
    body: Rect
    /**
     * Wall-nut Bowling's nut (the `bowlingnut` kind, Plant::UpdateBowling): `attack`, Plant::GetPlantAttackRect on the
     * minigame, the rect its blows land with (its body is GetPlantRect); `bounceSpeed`, how far it goes up or down a
     * tick on a slant, and how near its row it must be to strike or turn; `damage`, `helmDamage` and `shieldDamage`, its
     * blow and the blows a helm and a shield take alone; `bouncedBreaks`, the shields (the screen door) a nut that has
     * bounced strikes with its full blow instead. A nut that blows up on contact (`deathExplosion`) strikes no blow.
     */
    bowling?: {
        attack: { x: number; width: number }
        bounceSpeed: number
        damage: number
        helmDamage: number
        shieldDamage: number
        bouncedBreaks: string[]
    }
    /**
     * A plant that attacks on a rhythm, with a projectile or an area attack. Which way a projectile flies is the plant's
     * (`motion`), as Plant::Fire picks it by the plant; how fast and the like is the projectile's (ProjectileDefinition).
     */
    shooter?: {
        /**
         * The motion its projectile flies by, which also says what it aims at (the server's ProjectileMotionRegistry):
         * `straight`, when omitted, at the first thing ahead on its row and along it; `lob`, at the same, thrown up to
         * come down on it; `homing`, at the nearest thing anywhere.
         */
        motion?: string
        cadenceTicks: { min: number; max: number }
        initialDelayTicks: { min: number; max: number }
        windupTicks: number
        shotsPerBurst: number
        burstIntervalTicks: number
        /**
         * Plant::UpdateShooting: what is left of its windup as each shot of one firing goes, counting down (the Gatling
         * Pea's 68, 51, 35 and 18 of its 100); one shot as the windup ends (1) without.
         */
        firesAt?: number[]
        /**
         * Exactly one of `projectile` and `area`. Written as the projectile's id, or as `{id, ...}` with what this
         * plant's are to have their own way (`overrides`).
         */
        projectile?: string
        /** What of its projectile this plant's have their own way, the rest as the projectile is defined. */
        overrides?: ProjectileOverrides
        /** Plant::DoRowAreaDamage: hits every zombie in the row within reach, like the Fume-shroom. */
        area?: { damage: number; hitsShieldAndBody: boolean }
        /**
         * Its mouth: where the middle of what it fires (of its hitbox) leaves, whatever its size. Within the plant, or
         * from its `anchor`.
         */
        offset: Point
        /**
         * Plant::GetPeaHeadOffset: the mouth goes with a part of the plant as it moves, this track of the clip that
         * layer of its animation plays (the stem a pea shooter's head sways on).
         */
        anchor?: { layer: string; track: string }
        /** Reach beyond the plant body, like the puff-shroom's 230; unlimited when omitted. A motion that aims anywhere has none. */
        range?: number
    }
    producer?: {
        item: string
        /** How many of its item it throws at a time (the Twin Sunflower's two: Plant::UpdateProductionPlant); one without. */
        count?: number
        cadenceTicks: number
        initialDelayTicks: { min: number; max: number }
        /** Sun-shroom: produces `smallItem` until it grows after `ticks`, pausing production while growing. */
        growth?: { ticks: number; growingTicks: number; smallItem: string }
    }
    /** Lands, eats the grave in its cell, then disappears; shovels cannot dig it. */
    graveBuster?: { landTicks: { min: number; max: number }; eatTicks: number }
    /**
     * After the fuse it goes off and is gone: with `explosion` it explodes (the cherry bomb), with `freeze` it freezes
     * (the ice-shroom), and one with a `fire` has neither. An explosion may leave a crater in its cell for `crater.ticks` (the doom-shroom's,
     * Board::AddACrater). Zombies cannot damage it meanwhile, unless it is asleep.
     */
    fuse?: { ticks: number; explosion?: ExplosionDefinition; freeze?: FreezeDefinition; crater?: { ticks: number } }
    /**
     * Plant::BurnRow: as its fuse burns down, where it burns (Jalapeno.burns) hostile zombies take `damage`, as of a blast
     * that burns; the other side's ice in a row it burns has `iceTicks` left (Plant::DoSpecial).
     */
    fire?: { damage: number; iceTicks: number }
    /** Arms underground, rises, then explodes when a zombie enters the attack rect. */
    mine?: { armingTicks: number; riseTicks: number; attack: Rect; targeting: PlantTargeting; explosion: ExplosionDefinition }
    /** Swallows the first zombie in reach, then digests before it can bite again. */
    chomper?: { attack: Rect; targeting: PlantTargeting; biteDelayTicks: number; biteTicks: number; digestTicks: number; swallowTicks: number }
    /**
     * Plant::UpdateSquash: what comes within `reach` of its `attack` rect (its targeting's `eatingExtraRange` more for a
     * zombie eating) it leaps on, crushing all its `attack` rect is over then for `damage`. It looks for `lookTicks`,
     * crouches for `crouchTicks`, rises for `riseTicks`, up over it for the last `hoverTicks` of them, falls for
     * `fallTicks`, crushing `hitTicks` in, and lies there for `restTicks`.
     */
    squash?: {
        attack: Rect; damage: number; reach: number; targeting: PlantTargeting
        lookTicks: number; crouchTicks: number; riseTicks: number; hoverTicks: number; fallTicks: number; hitTicks: number; restTicks: number
    }
    /**
     * Plant::UpdateTanglekelp: the zombie in water that its `attack` rect touches (its targeting's `plantReach` further for a
     * hostile plant in water) it grabs, for `ticks`: `dragTicks` in it drags it under, `splashTicks` in it splashes, and at the
     * end both are gone.
     */
    kelp?: { attack: Rect; targeting: PlantTargeting; ticks: number; dragTicks: number; splashTicks: number }
    /** Plant::UpdateSpikeweed: what treads on its `attack` rect sets off an attack of `ticks`, which takes `damage` off all on it `hitTicks` in. */
    spikes?: { attack: Rect; damage: number; ticks: number; hitTicks: number }
    /** Plant::UpdateTorchwood: what flies through its `attack` rect and can be lit (ProjectileDefinition.lit) is. */
    torch?: { attack: Rect }
    /**
     * Plant::UpdateScaredyShroom: while a hostile zombie is near it hides, and holds its shots (a `shooter` beside it)
     * until it has come up again. Near is within `radius` of `center` (from the plant's corner, at its own x: the
     * original's mX), on its row or the `rowRange` rows either side. It goes down for `lowerTicks` (anim_scared),
     * stays down while one is near, and comes up for `raiseTicks` (anim_grow at its random rate).
     */
    fright?: { center: Point; radius: number; rowRange: number; lowerTicks: number; raiseTicks: { min: number; max: number } }
    /**
     * Zombie::AnimateChewSound for the hypno-shroom: a hostile zombie that chews it while it is awake turns to its side
     * (Zombie::StartMindControlled), and the plant is gone. The original's mVelX = 0.17 then does nothing: the zombie
     * picks its speed again as it stops eating (StopEating, StartWalkAnim, PickRandomSpeed).
     */
    mindControl?: true
    /** Explodes when eaten or otherwise destroyed by zombies. */
    deathExplosion?: ExplosionDefinition
    /**
     * What it plays, which the server keeps (server/plants/animation.ts); a plant without one is animated by its view.
     * With `from`, it plays another's (the explode-o-nut the wall-nut's), adding what it writes of its own (withFrom).
     */
    animation?: PlantAnimationDefinition
}

/**
 * One clip of an animation, a plant's or a zombie's, under the name its presentation has the pictures under. It loops
 * unless it has a `next`, is `once` or is held.
 */
export interface AnimationClip {
    /** How long it is, in frames: a loop comes round, and a clip played once ends, after this many (Reanimation::mFrameCount). */
    frames: number
    /** Frames a second (Reanimation::mAnimRate), drawn when the clip starts; written as a number or as `[min, max]`. */
    fps?: { min: number; max: number }
    /** In place of `fps`: it starts where that layer is and goes at its rate (a pea shooter's head idles with its body). */
    sync?: string
    /**
     * It lasts the ticks its plant has it fit as it starts (Animated.fitTicks: a grave buster's landing). With `fps` too,
     * that is its pace where there is nothing to fit, off the board.
     */
    fit?: true
    /** Plant::AnimateNuts: while zombies chew the plant it all but stops, and goes on at a rate drawn anew once they leave it. */
    chewed?: true
    /** It plays once, and its layer goes on to this clip. */
    next?: string
    /** It plays once, and its layer is gone (a blink). */
    once?: true
    /** It plays once, and stays on its last frame (REANIM_PLAY_ONCE_AND_HOLD) until its layer plays another. */
    hold?: true
    /** How far into itself it starts, a part of its length drawn when it does; written `[min, max]`. From its start when omitted. */
    start?: { min: number; max: number }
    /** Where parts of the plant are in each of its frames, for what goes with them (PlantDefinition.shooter.anchor). */
    tracks?: Record<string, Point[]>
    /**
     * Where the ground is under it in each of its frames (the Reanim's `_ground` x), counted the way its walker faces: a
     * zombie's Reanim faces left and has it as it is, a plant's faces right and has it negated. What walks on it goes as
     * far as its ground does (Reanimation::GetTrackVelocity, groundStep). In place of `fps`, it goes at the rate that
     * takes its walker at the walker's speed (Zombie::UpdateAnimSpeed); with `fps` (a bowled nut's roll), at that.
     */
    ground?: number[]
    /**
     * The parts of its length at which what it shows happens (Reanimation::ShouldTriggerTimedEvent): the bites of a
     * zombie eating, the fall of one dying.
     */
    marks?: number[]
}

/** What a plant or a zombie plays: its clips, and its layers with the clip each starts on. */
export interface AnimationDefinition {
    clips: Record<string, AnimationClip>
    /**
     * Its layers, drawn in this order (a later one on an earlier one's part), and the clip each starts with; `null`
     * for one that is not there until something plays a clip on it.
     */
    layers: Record<string, string | null>
}

export interface PlantAnimationDefinition extends AnimationDefinition {
    /** The clips its layers play from the start as it comes to a phase of its kind (Plant::PlayBodyReanim as mState changes). */
    phases?: Partial<Record<PlantPhase, Record<string, string>>>
    /** Plant::SetSleeping: the clips its layers play in place of their own while it is asleep (a mushroom by day). */
    asleep?: Record<string, string>
    /**
     * Plant::PlantInitialize for a plant that is not in play (the almanac, a packet's picture): the phase of its kind it
     * is in there, whose clips (`phases`) its layers show (the grown sun-shroom, the armed potato mine), and then
     * `layers`, `{layer: clip}`, what some layers show in place of those, `null` for none (the cherry bomb not going
     * off, the armed potato mine without the light it lights in play). Without it, a plant there is as it starts on the board.
     */
    offBoard?: { phase?: PlantPhase; layers?: Record<string, string | null> }
    /** Plant::FindTargetAndFire: the clip a layer plays from its start as the plant starts a shot. */
    fire?: Record<string, string>
    /**
     * Plant::DoBlink: every `ticks` (400 to 799 by default) the `blink` layer, over the others, plays one of these
     * clips, drawn by their weights (written `clip` for one, `{clip: weight}` for several: a nut's three); not while
     * the plant winds up to shoot or plays a clip it fires with (`fire`), nor, counting down, while it is asleep. With
     * `phases`, only while it is in one of them, the first blink `first` ticks after it comes to one (an armed potato
     * mine's, 400 to 4399). A shot ends its blink (Plant::EndBlink).
     */
    blink?: { clips: Record<string, number>; ticks: { min: number; max: number }; phases?: PlantPhase[]; first?: { min: number; max: number } }
}

/** The layer a plant blinks on. */
export const PLANT_BLINK_LAYER = 'blink'

/** Plant::PlantInitialize: the ticks between a plant's blinks, unless its animation says. */
export const PLANT_BLINK_TICKS = { min: 400, max: 799 }

/** One armor slot: its kind and full health. */
export interface ZombieArmor { type: string; health: number }

export interface ZombieDefinition {
    /** A Mod kind's own fields (ModField). */
    [field: ModField]: JsonObject | undefined
    /**
     * Its kind, the server's class of it (`zombie` when omitted; server/zombies/ZombieRegistry.ts): `polevaulter`,
     * `dancer`, `newspaper`, or a Mod's. Its own fields (`vault`, `dance`, `enrage`) go with the kind that takes them.
     * The base's are named as their presentations' `view`s, the client's classes of them.
     */
    kind?: string
    /**
     * Put down facing right from a zombie seed (the original puts none down so), it stands this much further right to
     * line up with the others: Zombie::UpdateReanim draws every zombie 90 further, flipped, which turns the plain
     * zombie about its body but not one whose body stands elsewhere in its frame. The pole vaulter's stands 6 left
     * of its frame (GetDrawPos) and 14.29 further right in it (its packet x, -8 against -3 at 0.35), so it takes
     * 6 + 14.29. The dancers turn round 6 further left (their presentation's turnedOffsetX), which they take back: the
     * Dancing Zombie's body stands 2 left in its frame, so -2 + 6, the Backup Dancer's 5.71 right, so 5.71 + 6. Zombies
     * that face right in the original (mind-controlled, a digger walking back) keep its place.
     */
    facingRightOffsetX?: number
    /**
     * Zombie::CanBeChilled by its type: kept from the cold, always (`true`) or in these states, so never frozen either
     * (the original's Zamboni, a bobsled team with its sled). See server/combat/cold.ts.
     */
    unchillable?: true | ZombieState[]
    /**
     * Zombie::CanBeFrozen by its type: kept from an ice-shroom's ice, always or in these states, it is only chilled,
     * not frozen nor hurt (a pole vaulter `airborne` in its jump).
     */
    unfreezable?: true | ZombieState[]
    /** Zombie::IsFireResistant: no fire pea burns it (server/combat/cold.ts), as none does one with a shield that is fireproof. */
    fireproof?: true
    /**
     * Plant::FindSquashTarget and DoSquashDamage by its type: how far behind a squash's attack rect it may be for the
     * squash to leap on it (`behind`: a pole vaulter, the football zombie), and how far off that rect the squash crushes it
     * still (`margin`: the football zombie).
     */
    squash?: { behind?: number; margin?: number }
    maxHealth: number
    /** X at which a headed zombie reaches the house. */
    boardEdgeX: number
    /**
     * Where a wave's zombie comes on, further right in a flag wave. `poolRows`: waves may send it down a pool row too
     * (Zombie::ZombieTypeCanGoInPool, server/level/waves.ts), or down a pool row `only`, from the first wave on
     * (Board::IsZombieTypePoolOnly).
     */
    spawn: { minX: number; maxX: number; flagWaveOffset: number; poolRows?: true | 'only' }
    speedPerTick: { min: number; max: number }
    body: Rect
    attack: Rect
    bite: { damage: number; cadenceTicks: number }
    /**
     * Zombie::mHelmType: worn on the head (cone, bucket), it takes damage after the shield and before the body
     * (TakeHelmDamage) and drops when depleted. `type` names it to the client and to level rules.
     */
    helm?: ZombieArmor
    /**
     * Zombie::mShieldType: held in front (newspaper, screen door), it takes damage first (TakeShieldDamage) without
     * chill, keeps the arm on and flashes alone; Board::TotalZombiesHealthInWave counts it at 0.2. One that is
     * `fireproof` keeps its zombie so while it holds it (a screen door).
     */
    shield?: ZombieArmor & { fireproof?: true }
    /** After losing the shield (Zombie::UpdateZombieNewspaper): stands still for pauseTicks, then walks at the new speed. */
    enrage?: { pauseTicks: number; speedPerTick: { min: number; max: number } }
    /**
     * A zomboni's (Zombie::UpdateZamboni, ZamboniDeath): it drives on its `walk` at a speed of its own, eats nothing and
     * crushes what it drives over; not in the original, it runs a hostile zombie down by its `bite`. `speed`: by where it is, in its side's own board x (sideX): `fast` from `fromX` on
     * down to `slow` at `toX`, set only while it is past `untilX`; before that, its `speedPerTick` as it came on.
     * `failingHealth`: below it, it runs down of itself as a headless zombie does. `runDown`: running a zombie down, it is
     * heard chewing it as it first bites it and again at its first bite `chewTicks` ticks on while it has one, and goes
     * at `speedScale` of its speed meanwhile. `ice`: the ice it leaves ends `behind` its corner, never nearer the house
     * than `leastX`, and lasts `ticks` after it last lays it. `popped`: its tires popped on spikes,
     * it blows up `ticks` on, on its other clip once in `highOneIn` times when nearer the house than `highWithinX`.
     */
    zomboni?: {
        speed: { fromX: number; toX: number; fast: number; slow: number; untilX: number }
        failingHealth: number
        runDown: { chewTicks: number; speedScale: number }
        ice: { behind: number; leastX: number; ticks: number }
        popped: { ticks: number; highOneIn: number; highWithinX: number }
    }
    /** A bobsled team (the `bobsled` kind, server/zombies/Bobsled.ts). */
    bobsled?: ZombieBobsled
    /** A dolphin rider (the `dolphin` kind, server/zombies/DolphinRider.ts). */
    dolphin?: ZombieDolphin
    /**
     * CutScene::PlaceStreetZombies: none of it stands in the street before a level, whatever its waves bring (the bobsled
     * team, which the original shows there only on Bobsled Bonanza).
     */
    offStreet?: true
    /**
     * CutScene::PlaceStreetZombies: one of it stands in the street before a level whatever its share of the slots, placed
     * before the others (the Zomboni; the gargantuars too in the original).
     */
    streetFirst?: true
    /**
     * What it plays, which the server keeps (server/zombies/animation.ts): its `body` on the clips the server has a
     * zombie play (ZOMBIE_CLIPS), and over it what it carries (ZOMBIE_FLAG_LAYER). With `from`, a zombie plays
     * another's (a cone zombie the plain zombie's), adding what it writes of its own (withFrom).
     */
    animation: AnimationDefinition
    tongueChance: number
    /**
     * Zombie::StartWalkAnim: how often it takes its second walk each time it sets off walking (`Rand(2)`, one in two
     * for a zombie with anim_walk2; always for the flag zombie, whose variant is fixed at 0).
     */
    walk2Chance: number
    /**
     * It can wear a ducky tube (Zombie::LoadPlainZombieReanim): each one that comes on wears one or not (spawnZombie), and
     * only one that does swims (zombieSwims). Absent, it swims without one, where its animation has a `swim`.
     */
    tube?: true
    /**
     * Zombie::GetDrawPos in water: how much less than it sinks the water hides of it (`below`), how much more for each
     * whole its size is short of 1 (`perScale`), and while it eats (`eating`): 7, 10 and 7 without, the snorkel zombie's 5,
     * 20 and 0 (hitRects' swum).
     */
    waterLine?: { below: number; perScale: number; eating: number }
    /**
     * Not in the original: where it goes into water and comes out of it (zombieOverWater), in place of
     * Zombie::CheckForPool's x + 45 and x + 75: while the pixels `front` and `back` right of where it stands are both
     * over water, as a side going left has them. The zomboni's 1 and 140, about its middle.
     */
    poolProbe?: { front: number; back: number }
    /**
     * ZombieDefinition: mZombieValue, mPickWeight and mFirstAllowedWave, the defaults of a level's zombiePool entry.
     * Every zombie has them: its value also sets the odds of the loot it drops (Zombie::DropLoot).
     */
    wave: { points: number; weight: number; firstWave?: number }
    /** Runs at the first plant (its `run` clip) and vaults over it once (its `jump`). */
    vault?: {
        runSpeedPerTick: { min: number; max: number }
        attack: Rect
        /**
         * The rect it finds a rolling nut to vault over with, from much further, then jumping where it stands: the
         * original's on Wall-nut Bowling (Zombie::ZombieInitialize, UpdateZombiePolevaulter), whose plants all roll.
         */
        bowlingAttack?: Rect
        /** Its attack rect in the air (Zombie::GetZombieAttackRect in PHASE_POLEVAULTER_IN_VAULT). */
        airborneAttack: Rect
        landedAttack: Rect
        landingOffset: number
        /**
         * Not in the original, whose pole vaulter never goes into water: how far through its jump it leaves the water it
         * jumps in, heard and without its foam from then, and how far its feet come down into it again, splashing. None of
         * it is heard nor seen when omitted.
         */
        water?: { leaves: number; lands: number }
    }
    /**
     * Zombie::mScaleZombie: the size its body is drawn at, 1 when omitted. Its walk takes it over its ground at this
     * size, its clip going the faster to keep its speed (UpdateZombieWalking, UpdateAnimSpeed). The original's 0.8 for
     * the dancers is in the base's converted art and Reanims instead (tools/pvz/oversized.py).
     */
    scale?: number
    /** It dances to the lawn's beat with a troupe (the original's dancers; the `dancer` kind, server/zombies/Dancer.ts). */
    dance?: ZombieDance
}

/**
 * A dancer (ZOMBIE_DANCER, ZOMBIE_BACKUP_DANCER). Every dancer on the lawn keeps one beat (DANCE_BEAT): on its first
 * beats it walks (its `walk`), on the rest it stands with its arm up (its `raise`). A troupe, a leader and those it
 * called up, stands still while any of it eats or is frozen, and goes slowed while any of it is chilled
 * (Zombie::ZombieNotWalking, IsMovingAtChilledSpeed). `lead`: it leads a troupe; without it, it is called up into one.
 */
export interface ZombieDance {
    lead?: DanceLead
    /** How it comes up out of the ground, called up into a troupe (PHASE_DANCER_RISING); out of a grave otherwise. */
    rise?: ZombieRise
}

/**
 * How a zombie comes up out of the ground while it rises (`riseTicks`), out of a grave (BoardDefinition.riseFromGrave,
 * PHASE_RISING_FROM_GRAVE) or called up into a troupe (ZombieDance.rise, PHASE_DANCER_RISING): Zombie::GetDrawPos. Its
 * body sits `depth` below and comes up over the last `riseTicks` of its rise (mAltitude, mBodyY); the ground hides as
 * much of it as it sits below, and the ticks it has still to rise, at most `settleTicks`, more (mClipHeight). Its body
 * and attack rects come down with it and are as much shorter (GetZombieRect, GetZombieAttackRect).
 */
export interface ZombieRise {
    depth: number
    riseTicks: number
    settleTicks: number
}

/** Zombie::UpdateZombieDancer: how a dancer leads its troupe. */
export interface DanceLead {
    /**
     * It comes on moonwalking (its `moonwalk`, at its own pace back over its ground, drawn turned round) for this many
     * ticks, or until a plant is in its way, then snaps its fingers (its `point`) and calls up its troupe. Its pace is
     * PlayZombieReanim's alone: UpdateAnimSpeed sets no rate for a clip whose ground runs backwards, so a chill does not
     * slow it, and one frozen in it stands once thawed until the moonwalk is through (Dancer).
     */
    moonwalkTicks: { min: number; max: number }
    /** The zombie it calls up into each place of its troupe: a dancer without a `lead`. */
    backup: string
    /**
     * The places of its troupe (mFollowerZombieID), each in a row from its own and across from where it stands, turned
     * round on the plants' side; one in a row zombies do not walk is left empty.
     */
    troupe: Array<{ row: number; x: number }>
    /** It holds the pose this long after calling them up (PHASE_DANCER_SNAPPING_FINGERS_HOLD). */
    holdTicks: number
    /**
     * Zombie::mSummonCounter: missing some of its troupe, with its head, it waits this long, then snaps its fingers
     * again on the beat its arm goes up, if it is left of `summonBeforeX` (on the plants' side, as far from the right).
     */
    summonTicks: number
    summonBeforeX: number
    /** Those it calls up come up out of the ground over this many ticks (PHASE_DANCER_RISING), standing still. */
    riseTicks: number
}

/**
 * Zombie::GetDancerFrame: the lawn's dance, the same for every dancer, by the level's ticks: `beats` beats of `ticks`
 * each, the first `walk` of them walking. The beat after them raises the arm from `armUpFrom` of the way through its
 * clip; the arm is raised again from the start at `raiseAgain` (PHASE_DANCER_RAISE_LEFT_2). The original counts the
 * app's updates (mAppCounter), which go on while the game is paused or away from the lawn; the level's ticks keep the
 * beat to the level, and to its saves.
 */
export const DANCE_BEAT = { ticks: 20, beats: 23, walk: 12, raiseAgain: 19, armUpFrom: 0.6 } as const

/** The layer a zombie's body plays on; the others are what it carries, going at their own pace (chill slows the body alone). */
export const ZOMBIE_BODY_LAYER = 'body'

/** The layer of a flag zombie's flag (Zombie::DropFlag drops it): a zombie with it carries a flag. */
export const ZOMBIE_FLAG_LAYER = 'flag'

/**
 * The clips the server has a zombie play, by what it does (Zombie::PlayZombieReanim): its animation has those it can
 * come to. `walk`, and `run` for a vaulter, walk on their ground; `eat` marks its bites and each death its fall;
 * `swim`, walking on its ground too, and `waterDeath`, which marks no fall, are what one that can does in water;
 * `standing` and `standing2` are how it stands off the board; `mowered` is the mower's own for every zombie
 * (zombieAnimation's MOWERED_CLIP), so no animation has it.
 */
export const ZOMBIE_CLIPS = {
    standing: 'idle', standing2: 'idle2', walk: 'walk', walk2: 'walk2', run: 'run', jump: 'jump', eat: 'eat', gasp: 'gasp',
    swim: 'swim', death: 'death', death2: 'death2', superLongDeath: 'superLongDeath', waterDeath: 'waterDeath', mowered: 'mowered',
    swimEat: 'swimEat', moonwalk: 'moonwalk', point: 'point', raise: 'raise',
} as const

/** The snorkel zombie's clips beyond every zombie's (Snorkel): its jump in, its swim under the water, its way up and back down. */
export const SNORKEL_CLIPS = { dive: 'dive', under: 'under', up: 'up', down: 'down' } as const

/** The zomboni's clips beyond its drive, its `walk` (Zomboni): its tires popped (anim_wheelie1), and the other way (anim_wheelie2). */
export const ZOMBONI_CLIPS = { popped: 'popped', poppedHigh: 'poppedHigh' } as const

/** The clips a bobsled zombie plays with its team (ZombieBobsled): pushing the sled, and jumping on it, held as it rides. */
export const BOBSLED_CLIPS = { push: 'push', jump: 'jump' } as const

/**
 * The dolphin rider's clips beyond every zombie's (ZombieDolphin): its walk with its dolphin, its jump into the water, its ride
 * and its dolphin's jump over a plant.
 */
export const DOLPHIN_CLIPS = { dolphinWalk: 'dolphinWalk', dive: 'dive', ride: 'ride', jump: 'jump' } as const

/**
 * A dolphin rider (ZOMBIE_DOLPHIN_RIDER; Zombie::UpdateZombieDolphinRider): with its dolphin it walks and rides at
 * `rideSpeedPerTick`, as it does out of the water without it (PickRandomSpeed), reaching with `rideAttack` as it rides and
 * `jumpAttack` in its dolphin's jump (GetZombieAttackRect), and without it swims at its `speedPerTick` with `swimAttack` and
 * `swimBody` (its mZombieRect).
 */
export interface ZombieDolphin {
    rideSpeedPerTick: { min: number; max: number }
    rideAttack: Rect
    jumpAttack: Rect
    swimAttack: Rect
    swimBody: Rect
}

/**
 * A bobsled team (ZOMBIE_BOBSLED; Zombie::UpdateZombieBobsled): a leader, which wears the sled as its helm, and one
 * riding behind it for each of its `places` but the first, each `spacing` further back (mFollowerZombieID). Each pushes
 * the sled at `speed` for `pushTicks` on its `push`, then jumps on (its `jump`) and rides it, until the sled breaks;
 * then each walks off the wreck for `crashTicks` and goes its own way.
 */
export interface ZombieBobsled {
    /** Its mVelX with its sled. */
    speed: number
    spacing: number
    pushTicks: number
    crashTicks: number
    /**
     * Each place, the leader's first: how high it rides as it pushes (mAltitude, ZombieInitialize), and from where its
     * jump takes it up to `rideAltitude` (UpdateZombieBobsled).
     */
    places: Array<{ altitude: number; jumpFrom: number }>
    rideAltitude: number
    /**
     * The leader's body while it has its sled (mZombieRect). Not in the original, whose bobsleds never meet water:
     * where the team goes into water and comes out of it (as a zombie's `poolProbe`), and how much nearer its back
     * than its leader's its splash is.
     */
    sled: { body: Rect; poolProbe: { front: number; back: number }; splashBack: number }
    /**
     * With its sled, each keeps its row's ice of its side `keepTicks` at least, and the leader, past the ice's edge by
     * more than `inset`, takes `damage` a tick, without a flash. A wave sends a team only while some row's ice of the
     * zombies' reaches nearer the house than `waveX` (Board::CanAddBobSled), and down a row with ice
     * (RowCanHaveZombieType).
     */
    ice: { keepTicks: number; inset: number; damage: number; waveX: number }
    /** Board::SpawnZombieWave: with no ice for it, `count` of `zombie` come in its place. */
    withoutIce: { zombie: string; count: number }
}

/**
 * What a projectile is and does to what it hits: its kind, its hitbox, its hit, whether a hit uses it up (`pierce`),
 * and how it flies each way a launcher may send it, each the original's when omitted.
 */
export interface ProjectileDefinition {
    /**
     * Its kind, the server's class of it and the client's view of it (`projectile` when omitted; ProjectileRegistry):
     * a `projectile` takes its `damage` off what it hits; a `mowing` one, a lawn mower running, crushes what of the
     * other side it hits (Zombie::MowDown, a plant squashed), slowing as it chews (LawnMower::UpdatePlaying): a row's
     * mower sets off as the level's `lawnMower`, of this kind, when a zombie reaches it (Mower). A `poolcleaner` is one
     * that sucks up what it meets and goes through water. A `firepea` burns what it hits (FirePea).
     */
    kind?: string
    /** Taken off what it hits, by a `projectile`. */
    damage?: number
    /**
     * A hit does not use it up: it hits all it meets, each once, and flies on until its motion ends, as a lawn mower
     * runs through its row. Without it, it hits the nearest thing it meets and is gone.
     */
    pierce?: true
    /**
     * Projectile::DoSplashDamage: what else of the other side it reaches where it hits, on its row and `rows` either
     * side, as wide as its hitbox or `width` from its back on, takes a third of its damage; less each when that would
     * come to more than `most` times its damage in all. A melon's are 1 row and 7 times, a fire pea's its own row, 100
     * wide and once.
     */
    splash?: { rows: number; width?: number; most: number }
    /** DAMAGES_SUBMERGED: it hits a zombie under water (Zombie.submerged), once it is down to it (the throwers'). */
    submerged?: true
    /** The projectile a torchwood turns it into (Projectile::ConvertToFireball, ConvertToPea); none lights it without one. */
    lit?: string
    hitbox: Rect
    /** Slows the target for this many ticks, renewed by each hit. */
    chillTicks?: number
    /** Flying straight: how far a tick, 3.33. */
    speed?: number
    /** Flying straight: it disappears after this many ticks, like the puff-shroom's spore; never when omitted. */
    lifetimeTicks?: number
    /**
     * Thrown (the `lob` motion): the ticks it takes to its target, 120. It is thrown up under the same gravity whatever
     * this is, as hard as brings it back down by then: lower and flatter the sooner.
     */
    flightTicks?: number
    /**
     * Thrown: it only hits coming down below a height over the ground of its row (its hitbox's bottom), wherever it
     * was thrown from: 105 for a zombie, the cabbage's as the cabbage-pult throws it, and 77 for a plant, which stands
     * lower (the basketball's, from the catapult's arm). This is how much higher this one hits either: a kernel 25, the
     * butter 27, a melon 39.
     */
    landingOffset?: number
    /** Thrown: the angle it leaves at, forward (clockwise thrown right): 0.88, the cabbage's and the butter's; the kernel leaves at 0, a melon at 1.26. */
    rotation?: number
    /** Thrown: how fast it tumbles forward, a tick, picked between the two: 0.02 to 0.08, the cabbage's; the kernel's 0.08 to 0.2. */
    spin?: [number, number]
    /** Homing: how far a tick, 2. */
    homingSpeed?: number
    /** Homing: how much more it turns toward its target for each tick it has flown, 0.001. */
    turn?: number
}

/** What of a projectile a plant firing it may have its own way: all but its hitbox, its kind and what it is lit as. */
export type ProjectileOverrides = Omit<ProjectileDefinition, 'hitbox' | 'kind' | 'lit'>

export interface ItemDefinition {
    /**
     * Sun goes to the sun bank; money (Coin::IsMoney) goes to the player's coins, in original coin units; an unlock (a
     * present of Coin::IsPresentWithAdvice) unlocks a mode of the main menu as it is picked up, and never fades.
     */
    kind?: 'sun' | 'money' | 'unlock'
    /** An unlock's mode (PlayerInfo::mHasUnlockedMinigames and the rest). */
    unlocks?: ChallengePageId
    /** An unlock's advice, shown once it has flown to its place; it goes when that is over (Coin::UpdateCollected). */
    advice?: string
    value: number
    width: number
    height: number
    /** Coin::GetSunScale: drawn and collected at this scale, like the small sun's 0.5. */
    scale?: number
    /** Coin::GetDisappearTime: ticks on the ground before fading; 750 when omitted. */
    lifetimeTicks?: number
    /** Coin::MouseHitTest's aExtraClickSize: it takes clicks this much further around (the sun's 15); none when omitted. */
    clickPadding?: number
    /** Coin::MouseHitTest's aOffsetY: it takes clicks this much lower (the presents' -20, drawn as much higher). */
    clickOffsetY?: number
}

/**
 * `icon`: cell `index` of a sprite cut into 70×70 cells, seven to a row (IMAGE_ACHEESEMENTS_ICONS). `trigger`: how a
 * level grants it, `{kind, ...settings}` for the trigger registered under `kind` (the server's AchievementTriggerRegistry);
 * without one, nothing grants it yet.
 */
export interface AchievementDefinition {
    titleKey: string
    descriptionKey: string
    icon: { sprite: string; index: number }
    trigger?: AchievementTrigger
}

export interface AchievementTrigger { kind: string; settings: JsonObject }

/** `points` is the wave's whole budget: the listed zombies spend it first, the rest is picked from the zombie pool. */
export interface LevelWave { zombies: string[]; flagWave?: boolean; points?: number }

/**
 * The level rule registered under `kind` (the server's LevelRuleRegistry) builds `count` waves and may change how the
 * level plays, as the original's Challenge code does for its modes; the other keys are its own settings.
 */
export interface LevelRule { kind: string; count: number; settings: JsonObject }

export interface LevelDefinition {
    /**
     * Its number in the Adventure (1-1's 1, 2-1's 11): the HUD's "Level 1-1", and what the original's checks of the
     * level number compare (Board::mLevel). A level outside the Adventure (the test levels) has none: it shows its name
     * (its presentation's `nameKey`) and is past every such check, as the original's other modes are (pastAdventureLevel).
     */
    adventureIndex?: number
    /**
     * Coin::MouseHitTest in Whack-a-Zombie (IsWhackAZombieLevel): every item, the award too, takes clicks `size` further
     * around and `height` more below, where it has no `clickPadding` of its own.
     */
    itemClickPadding?: { size: number; height: number }
    persistent?: boolean
    /** False: the level grants no achievements (debug and test levels). */
    achievements?: boolean
    board: string
    /** The time of day it is played at, one of its board's (BoardDefinition.times); `/time` may change it in play. */
    time: string
    activeRows: number[]
    startingSun: number
    /**
     * A fixed bank, `null` an empty slot (the sandboxes' ten, for `/seed` to fill). Without it and a conveyor, the bank
     * follows the original: the available seeds fill it when they fit (the first adventure's first seven levels), and
     * the seed chooser opens when there are more.
     */
    seedPackets?: Array<string | null>
    /** `team`: `zombies` places a plant on the zombies' side, facing left. */
    initialPlants?: Array<{ seedId: string; row: number; column: number; team?: Team }>
    /** Board::CanPlantAt on Wall-nut Bowling: the player plants nothing right of `column` (the red line). */
    plantingLine?: { column: number }
    /**
     * The mower waiting at each active row's end, set off when a zombie reaches it: a projectile that mows. A pool row
     * has the settings' `poolMower` in its place, once that is bought.
     */
    lawnMower: string
    /**
     * The sun that falls from the sky (Board::UpdateSunSpawning): its time's (BoardTime.skySun) when left out,
     * this one when named, none when null (Wall-nut Bowling, the conveyor levels).
     */
    skySun?: string | null
    /** Board::AddGraveStones: per column, graves on random free rows. */
    graves?: Array<{ column: number; count: number }>
    /** Board::PickGraveRisingZombieType: one per grave after the final wave, by weight. Omitted in the source, its
     *  time's that the level's waves or pool bring (mZombieAllowed), all of them where it names no zombies; a lawn
     *  with graves must end up with some. */
    graveZombies?: Array<{ id: string; weight: number }>
    /** Board::SpawnZombiesFromPool: how many come up out of the pool rows after the final wave, 3 unless given (2 on the original's levels 21, 22, 31 and 32). */
    poolZombies?: number
    /**
     * The waves as listed; a level has these or `rules`, or neither: a level without waves (the sandboxes) has no
     * zombies but those put down, and never ends, its award never dropping.
     */
    waves?: LevelWave[]
    /** The level rule that builds the waves when the level starts and may change the level's play. */
    rules?: LevelRule
    zombiePool?: Array<{ id: string; points: number; weight: number; firstWave?: number }>
    /** Ticks to the first wave; 1800 when omitted (ZOMBIE_COUNTDOWN_FIRST_WAVE). */
    firstWaveTicks?: number
    /**
     * CutScene::PlaceStreetZombies: the street's slots for the level's zombies, STREET_CAPACITY (10) unless given
     * (streetZombies). The original gives 18 on its levels 10, 20, 30 and 40 (the conveyor belt levels and Stormy Night)
     * and 15 on level 25 (Big Trouble Little Zombie).
     */
    previewCapacity?: number
    /**
     * Board::PickZombieWaves: the most zombies a wave's random picks fill it up to, MAX_ZOMBIES_IN_WAVE (50) unless
     * given (planWaves); the zombies a wave lists come whatever their number.
     */
    waveCapacity?: number
    conveyor?: {
        initialSeed?: string
        initialDelayTicks?: number
        seeds: Array<{ id: string; weight: number }>
        capacity: number
        spacing: number
        entryX: number
        moveTicks: number
        spawnDelay: Array<{ minPackets: number; ticks: number }>
        insertionGap: number
        removalGap: number
    }
    /**
     * False when the packets skip their opening recharge and start ready (SeedPacket::SetPacketType on Whack-a-Zombie,
     * Scary Potter and similar levels); planting still recharges them (SeedPacket::WasPlanted).
     */
    openingRecharge?: false
    /** The tools the level offers instead of the ones the player has collected (CutScene::ShowShovel): Whack a Zombie's none. */
    tools?: string[]
    nextLevel?: string
    /** Its scripted flow (CutScene, the tutorials): a registered TutorialScript's ID. A level without one has none. */
    tutorial?: string
    /**
     * Board::SetTutorialState's hints: the strings key each step of its tutorial shows ('' or none: the advice goes as the
     * step comes), in `style` (the last step's `tutorial-level1`, any other's `tutorial-level1-stay` without one), in the intro
     * too with `duringIntro`.
     */
    tutorialAdvice?: { steps: Record<string, string>, style?: 'hint-stay' | 'tutorial-level1-stay', duringIntro?: true }
    /**
     * `tool` and `unlock` record what they give in the profile when the level is won: a tool every level with tools has
     * from then on (the shovel), an unlock its main menu entry (the almanac), whose award page button can open the page
     * it unlocks before the next level (AwardScreen::StartButtonPressed).
     */
    award: { kind: 'seed'; id: string }
        | { kind: 'tool'; id: string; titleKey: string; nameKey: string; descriptionKey: string; width: number; height: number }
        | { kind: 'unlock'; id: string; titleKey: string; nameKey: string; descriptionKey: string; width: number; height: number; opens?: AwardOpens
            /** The main menu entry the award unlocks once collected (LawnApp::CanShowAlmanac, CanShowStore, CanShowZenGarden). */
            unlocks?: UnlockedEntry }
        | { kind: 'note'; id: string; titleKey: string; width: number; height: number }
}

export interface Point { x: number; y: number }

export interface Rect extends Point { width: number; height: number }

/**
 * The page the award page's button opens before the next level: the almanac (level 15), or the store (level 25), which
 * with `dialog` opens with Crazy Dave's lines from that one on (StoreScreen::SetupForIntro).
 */
export interface AwardOpens { page: 'almanac' | 'store'; buttonKey: string; dialog?: number }

export type UnlockedEntry = 'almanac' | 'store' | 'garden'
