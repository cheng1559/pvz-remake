[简体中文](GAMEPLAY.zh-CN.md)

# Gameplay

Every level and unit follows the original *Plants vs. Zombies* (Steam Game of the Year edition, 1.2.0.1096), and each rule names where it comes from in the original; deliberate changes are marked.

## Scope

- Adventure mode is playable and connected from 1-1 through 3-10: every Day, Night and Pool level. The levels after 3-10 are not implemented.
- The main menu uses the original's image buttons and its Reanim entrance animation. Options has working settings and in-game actions.
- The Almanac and the Store have their own content and interactions. The other game modes (mini-games, puzzles, survival) are not implemented.
- The debug console is available in Debug and Release builds: press `/`, or double-tap the bottom-right corner in mobile mode. See [Debug Console](DEBUG_CLI.md).

## Conventions

- **Ticks.** Play advances in ticks of 1/100 s, the original's logic rate. An animation rate in fps is frames per second.
- **Rows and columns** are counted from 1, from the top and from the left, as the debug console counts them. The original's code and this project's level data count from 0; a value quoted from them says so.
- **Coordinates** are pixels of the original 800 × 600 screen, x to the right and y downwards.
- **First adventure** means play before the player profile has finished Adventure mode once (the original's `LawnApp::IsFirstTimeAdventureMode`; here the profile's `finishedAdventure` is 0). Crazy Dave's dialogues, the tutorials and some limits apply only then.
- **Names.** `Class::Method` and `UPPER_CASE` names are the original's functions and constants. Lower-camel names, paths and JSON keys are this project's: code under `assets/scripts/` (`server/`, `client/`, `shared/`), gameplay data under `mods/pvz-base/gameplay/` and presentation data under `mods/pvz-base/presentation/`.
- **Differs from the original** marks a deliberate difference; everything else follows the original. [Differences from the original](#differences-from-the-original) collects them.

## Adventure

### Level overview

Every level has lawn mowers. Waves are numbered from 1; a flag wave also brings the Flag Zombie and plain Zombies (see [Waves](#waves)). The "introduced" zombie is placed on the listed waves before the random picks.

| Level | Lawn | Rows | Starting sun | Sky sun | First wave (ticks) | Waves | Flag waves | Zombie pool | Introduced | Award |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1-1 | Day | 3 | 150 | Yes | 1800 | 4 | none | Zombie | — | Sunflower |
| 1-2 | Day | 2–4 | 50 | Yes | 1800 | 6 | 6 | Zombie | — | Cherry Bomb |
| 1-3 | Day | 2–4 | 50 | Yes | 1800 | 8 | 8 | Zombie, Conehead | Conehead (5, 8) | Wall-nut |
| 1-4 | Day | 1–5 | 50 | Yes | 1800 | 10 | 10 | Zombie, Conehead | — | Shovel |
| 1-5 | Day | 1–5 | 0 | No | 200 | 8 | 8 | Zombie, Conehead | — | Potato Mine |
| 1-6 | Day | 1–5 | 50 | Yes | 1800 | 10 | 10 | Zombie, Conehead, Pole Vaulting | Pole Vaulting (6, 10) | Snow Pea |
| 1-7 | Day | 1–5 | 50 | Yes | 1800 | 20 | 10, 20 | Zombie, Conehead, Pole Vaulting | — | Chomper |
| 1-8 | Day | 1–5 | 50 | Yes | 1800 | 10 | 10 | Zombie, Conehead, Buckethead | Buckethead (6, 10) | Repeater |
| 1-9 | Day | 1–5 | 50 | Yes | 1800 | 20 | 10, 20 | Zombie, Conehead, Pole Vaulting, Buckethead | — | Zombie note |
| 1-10 | Day | 1–5 | 0 | No | 100 | 20 | 10, 20 | Zombie, Conehead, Pole Vaulting, Buckethead | — | Puff-shroom |
| 2-1 | Night | 1–5 | 50 | No | 1800 | 10 | 10 | Zombie, Newspaper | Newspaper (6, 10) | Sun-shroom |
| 2-2 | Night | 1–5 | 50 | No | 1800 | 20 | 10, 20 | Zombie, Conehead, Buckethead, Newspaper | — | Fume-shroom |
| 2-3 | Night | 1–5 | 50 | No | 1800 | 10 | 10 | Zombie, Conehead, Screen Door | Screen Door (6, 10) | Grave Buster |
| 2-4 | Night | 1–5 | 50 | No | 1800 | 20 | 10, 20 | Zombie, Conehead, Pole Vaulting, Screen Door | — | Suburban Almanac |
| 2-5 | Night | 1–5 | 0 | No | 200 | 8 | — | Whack a Zombie's own | — | Hypno-shroom |
| 2-6 | Night | 1–5 | 50 | No | 1800 | 10 | 10 | Zombie, Conehead, Football | Football (6, 10) | Scaredy-shroom |
| 2-7 | Night | 1–5 | 50 | No | 1800 | 20 | 10, 20 | Zombie, Conehead, Screen Door, Football | — | Ice-shroom |
| 2-8 | Night | 1–5 | 50 | No | 1800 | 10 | 10 | Zombie, Conehead, Dancing | Dancing (6, 10) | Doom-shroom |
| 2-9 | Night | 1–5 | 50 | No | 1800 | 20 | 10, 20 | Zombie, Conehead, Screen Door, Dancing | — | Zombie note |
| 2-10 | Night | 1–5 | 50 | No | 100 | 20 | 10, 20 | Zombie, Conehead, Screen Door, Football, Dancing | — | Lily Pad |
| 3-1 | Pool | 1–6 | 50 | Yes | 1800 | 10 | 10 | Zombie, Conehead | — | Squash |
| 3-2 | Pool | 1–6 | 50 | Yes | 1800 | 20 | 10, 20 | Zombie, Conehead, Buckethead, Newspaper, Football | — | Threepeater |
| 3-3 | Pool | 1–6 | 50 | Yes | 1800 | 20 | 10, 20 | Zombie, Conehead, Snorkel | Snorkel (11, 20) | Tangle Kelp |
| 3-4 | Pool | 1–6 | 50 | Yes | 1800 | 30 | 10, 20, 30 | Zombie, Conehead, Pole Vaulting, Buckethead, Newspaper, Snorkel | — | Car keys |
| 3-5 | Pool | 1–6 | 50 | Yes | 1800 | 20 | 10, 20 | Zombie, Conehead, Football, Snorkel | — | Jalapeno |
| 3-6 | Pool | 1–6 | 50 | Yes | 1800 | 20 | 10, 20 | Zombie, Conehead, Zomboni, Bobsled Team | Zomboni (11, 20) | Spikeweed |
| 3-7 | Pool | 1–6 | 50 | Yes | 1800 | 30 | 10, 20, 30 | Zombie, Conehead, Buckethead, Snorkel, Zomboni, Bobsled Team | — | Torchwood |
| 3-8 | Pool | 1–6 | 50 | Yes | 1800 | 20 | 10, 20 | Zombie, Conehead, Dolphin Rider | Dolphin Rider (11, 20) | Tall-nut |
| 3-9 | Pool | 1–6 | 50 | Yes | 1800 | 30 | 10, 20, 30 | Zombie, Conehead, Pole Vaulting, Buckethead, Zomboni, Bobsled Team, Dolphin Rider | — | Zombie note |
| 3-10 | Pool | 1–6 | 50 | No | 100 | 30 | 10, 20, 30 | Zombie, Conehead, Buckethead, Snorkel, Zomboni, Bobsled Team, Dolphin Rider | — | Sea-shroom |

The night levels' graves, by column (counted from 1):

| Levels | Graves | Columns 4 / 5 / 6 / 7 / 8 / 9 |
| --- | --- | --- |
| 2-1, 2-2, 2-3 | 4 | – / – / – / 1 / 1 / 2 |
| 2-4, 2-6, 2-8 | 7 | – / – / 1 / 1 / 2 / 3 |
| 2-7, 2-9 | 11 | – / 1 / 2 / 2 / 3 / 3 |
| 2-10 | 13 | 1 / 2 / 2 / 2 / 3 / 3 |
| 2-5 | 9, its own (see [2-5](#2-5-whack-a-zombie)) | from column 4 |

These are `Board::InitLevel`'s layouts for levels 11–20 in Steam 1096, whose columns count from 0 (1/1/2 from column 6, 1/1/2/3 from column 5, 1/2/2/3/3 from column 4 for levels 17 and 19, 1/2/2/2/3/3 from column 3).

### Waves

The adventure rule (`server/rules/adventure.ts`) builds the waves as `Board::PickZombieWaves` does; Wall-nut Bowling and the conveyor levels use it with a multiplier, and Whack a Zombie has its own.

1. **Points.** A wave's points are its index from 0 divided by 3, plus 1: waves 1–3 have 1, waves 4–6 have 2, and so on up to 7 for waves 19–20. (The original's `wave * 2 / 5 + 1` after a finished adventure is not used.)
2. **Flag waves** are the last of every ten waves, or the last wave of a level with fewer than ten; 1-1 has none (`Board::IsFlagWave`, `GetNumWavesPerFlag`). A flag wave first gets min(points, 8) plain Zombies and the Flag Zombie, paid out of its points multiplied by 2.5 (the settings' `flagWave`, `maxPlain` 8).
3. **Level multiplier** (`pointsScale`): ×4 on Wall-nut Bowling (1-5), ×3 on the conveyor levels 1-10, 2-10 and 3-10.
4. **Introduced zombies** (`fixedZombies`) are put on their waves: the middle wave and the last.
5. **The final wave** gets one of each weighted zombie in the level's pool that it does not have yet (`PutInMissingZombies`).
6. **The rest** of the points is spent at random by the pool's weights, among the zombies that cost no more than what is left and are allowed on that wave (`firstWave`), until the wave holds 50 zombies (`MAX_ZOMBIES_IN_WAVE`; a level's `waveCapacity` gives its own).

A zombie costs its `zombiePool` entry's points, otherwise its own `wave.points` (table in [Zombies](#zombies)). Each zombie of a wave picks its row as the original does: the last two picks are smoothed out, and a row whose lawn mower has just gone off is picked far less often for the next wave and half as often for the one after. Only the rows it may come down are picked from (`Board::RowCanHaveZombieType`); the others keep their last picks as they are:

- A pool row (every cell of it water) takes none in the first five waves, and after them only the Zombie, the Flag Zombie, the Conehead and the Buckethead (`spawn.poolRows`; `Zombie::ZombieTypeCanGoInPool`). A row with only some cells of water takes any.
- The Snorkel Zombie and the Dolphin Rider Zombie go down pool rows alone, in the first five waves too (`spawn.poolRows: "only"`; `Board::IsZombieTypePoolOnly`). With no pool row, no row takes it and it comes on in the last one (`Board::PickRowForNewZombie`).
- On a lawn with no water, the Dancing Zombie comes down only a row with a row for zombies on either side, where its Backup Dancers go (`dance.lead.troupe`): rows 2–4 of the front yard.
- The Bobsled Team comes down only a row with the zombies' ice (see [Bobsled Team](#bobsled-team)).
- With no row it may come down, it comes down the last one.

Timing (`server/level/waves.ts`, `Board::UpdateZombieSpawning`):

- The first wave comes at the level's `firstWaveTicks`, 1800 when none is given (`ZOMBIE_COUNTDOWN_FIRST_WAVE`).
- A level with neither `waves` nor `rules` (the sandboxes `pvz:sandbox-day` and `pvz:sandbox-night`) has no waves: no zombies come but those put down, its award never drops and it never ends.
- The next wave comes 2500–3099 ticks after the last, or 4500 before a flag wave.
- From 400 ticks after a wave comes, once its zombies are worn down to 50–65 % of their starting health (rolled for each wave), the next wave comes within 200 ticks; before a flag wave, only once they are all gone. A wave's health counts the body and the helm in full and a shield at 0.2 (`Board::TotalZombiesHealthInWave`), for its zombies on the zombies' side that are walking, eating or in the air.
- A flag wave's huge-wave warning appears 5 ticks before it is due and then holds it for 751 ticks; its sound plays 25 ticks in, and the music bursts with 700 ticks left at night and 400 by day.
- Each wave is announced 5 ticks ahead (`Board::NextWaveComing`): the first with the "awooga", a flag wave with the siren, and the last wave with its banner.
- After the last wave, the graves open (see [Graves](#graves)), zombies come up out of the pool (see [Zombies in water](#zombies-in-water)), and the award drops from the last zombie of the zombies' side to go; zombies on the plants' side do not hold it back (`Board::AreEnemyZombiesOnScreen`). As it drops, every other zombie not dead or dying vanishes (`Board::RemoveAllZombies`). **Differs from the original:** with no zombie to drop it, the award comes down in the middle of the lawn, 40 px right of and below the corner of the cell at row 3, column 5 (where `Challenge::SpawnLevelAward` puts one); the original drops none.

### Day: 1-1 to 1-10

#### 1-1 to 1-4

- **1-1** is played on row 3 alone with four waves of Zombies. On a first adventure the planting tutorial (`plantingTutorial`) holds the sky sun and the waves back: the first Peashooter planted lets the sun fall, and the second starts the waves (the original counts any two plants on the lawn, `Board::MouseDownWithPlant`, where the bank has only the Peashooter). Without a Peashooter in the bank the tutorial is skipped. Award: Sunflower.
- **1-2** uses rows 2–4. On a first adventure the Sunflower tutorial (`sunflowerTutorial`) prompts the player to plant Sunflowers, until three plants that make sun are planted (`Board::CountSunFlowers`: Sunflowers, Twin Sunflowers and Sun-shrooms, `Plant::MakesSun`); without a Sunflower in the bank it is skipped. Award: Cherry Bomb.
- **1-3** uses rows 2–4 and introduces the Conehead on waves 5 and 8. Award: Wall-nut.
- **1-4** uses all five rows. Award: the Shovel, a tool award. It records the shovel in the profile's `tools` when the level is won; from then on every level has it but one with tools of its own (Whack a Zombie has none) (the original's level 5, `CutScene::ShowShovel`). Picked up, it is heard as `SOUND_SHOVEL` alone (its presentation's `collectSounds`; `Coin::Collect`, 0x435DC0, on a first adventure's level 4).
- On 1-3, 1-4, 1-6 and 1-7, on a first adventure, the more-sun reminder (`moreSunTutorial`, `Board::UpdateTutorial`) asks for more Sunflowers once five waves have come, while fewer than three plants that make sun are planted (as the Sunflower tutorial counts them) and a Sunflower packet is ready. It never delays the waves.

#### 1-5: Wall-nut Bowling

- **Intro.** Crazy Dave's two dialogues and the shovel lesson come from `shovelTutorial`. On a first adventure Dave says lines 2400–2406; three Peashooters stand on the lawn (row 2 column 6, row 3 column 8, row 4 column 7), the shovel is up during the intro and the player digs them up; Dave then says 2410–2415. A replay goes straight to 2411–2415. The client's `CrazyDaveView` only plays Dave's animation, shows the original's lines and sends the interaction commands.
- **Play.** Eight waves of Zombies and Coneheads at four times the points; no starting sun and no sky sun; the first wave at tick 200. The red line keeps planting to columns 1–3 (`plantingLine`).
- **Conveyor.** It starts with a Wall-nut and supplies bowling Wall-nuts and Explode-o-nuts 85:15 (see [Conveyor belt](#conveyor-belt) and [Bowling nuts](#bowling-nuts)).
- **No money** drops on Wall-nut Bowling (`Board::DropLootPiece`).
- **Award:** Potato Mine.

#### 1-6 to 1-9

These levels follow the reference `Challenge.h`, `Board::PickZombieWaves`, `Challenge::UpdateConveyorBelt` and `LawnApp::GetAwardSeedForLevel`:

| Level | Waves | New | Award |
| --- | --- | --- | --- |
| 1-6 | 10 | Pole Vaulting Zombie (waves 6 and 10) | Snow Pea |
| 1-7 | 20 | — | Chomper |
| 1-8 | 10 | Buckethead Zombie (waves 6 and 10), without Pole Vaulting Zombies | Repeater |
| 1-9 | 20 | — | the zombie note |

1-6 and 1-7 take every available seed into the bank, five and six, which fit it; 1-8 and 1-9 open the seed chooser to choose six from the shared catalog (see [When the chooser opens](#bank-size-and-when-the-chooser-opens)).

**Available seeds** are the ones the player owns (`LawnApp::HasSeedType`):

- The profile keeps them in `seeds`. A won level adds its award seed, and a store purchase of kind `seed` adds the plant it sells.
- The gameplay settings' `seedBank.startingSeeds` (the Peashooter) are owned from the start.
- The level gets the list as `ownedSeeds` in its start packet and keeps it in its save. Without a player, every catalog seed is available.
- The chooser, and a chooser left open in a save, accept only those seeds. A confirmed bank may hold any installed seed (`/seed`). An award's packet shows the seed's own cost.

**The zombie note** (1-9's award) uses its own dropped image, fades in place, and leads to the award page through a 500-tick black transition (other awards take 600 ticks and fade to white), with the paper sound and the `pageImages` layout (the day lawn, the note and its text).

#### 1-10: conveyor belt

- The existing conveyor with seven free plant types, weighted Peashooter 20, Cherry Bomb 20, Wall-nut 15, Repeater 20, Snow Pea 10, Chomper 5 and Potato Mine 10.
- No starting sun and no sky sun. The first wave comes at tick 100, the first packet at tick 200. Waves have three times the points.
- The duplicate and repeat weights and the last seed supplied survive saves.
- Award: the Puff-shroom, which leads on to 2-1.

### Night: 2-1 to 2-10

The night levels reuse the shared level and chooser flow on the night lawn. No sun falls from the sky. The night music uses the same `MusicSystem`, reproducing scheme 2's drum entry at the melody's next order and its melody crossfade; presentation saves keep where each part is.

#### Graves

**Placement.**

- Each level's graves stand in the columns listed in the [overview](#level-overview), each on a different random row.
- The opening graves draw their rows from their own seeded random stream over all six row indices, retrying inactive or occupied rows (`Board::AddGraveStones`; 1096 also draws the reserved sixth row on five-row lawns).
- A hash of the board seed, the row and the column gives each cell its stone variant (0–19) and pixel offsets (−5 to 4 on each axis), so a grave that comes back in the same cell looks the same, also after loading a save.
- One opening grave, picked at random, is the level's special grave (`Board::PickSpecialGraveStone`) and is drawn with the atlas's special stones; graves in row 1 use that row's own stones.

**On the lawn.**

- Ordinary planting on a grave is refused with the original's advice. Grave cells show no placement preview and no mobile guide.
- The graves rise with dirt particles and the rumble once the intro has panned back to the lawn, which delays the lawn mowers and "Ready, Set, Plant" by 100 ticks.
- A save puts the graves back at their height at once, a paused save included.
- **Not in the original**, which has no grave in water: in a water cell a grave is drawn 35 px lower and cut off at the water's line, 90 px below the top of its cell, without its mound, and the plain swimmer's foam is at the line while the stone shows (`graves.water`). It stands on the bottom and does not float. In the board's first column it is drawn 5 px further right and in its last 5 px further left, off the pool's edges. As its stone comes out of the water it splashes as a zombie coming out of the pool does (`plant_water`), without the dirt and the rumble. A Grave Buster in a water cell, on a grave or not, is drawn where a grave is there and does not float either, and so is its planting preview; the grave seed's preview is as on land, but as far off the pool's edges as a grave there. The rules are those of any grave.
- **Not in the original**, which has no grave in water: a zombie from one comes up as the original's come up out of the pool (`Zombie::RiseFromGrave`, `riseOutOfWater`). It is in the water from the start, on its swim, and comes up over 50 ticks from 150 px below to the depth it swims at (40 times its `scale`; none for a Dolphin Rider Zombie, which rides its dolphin from the start), taking no damage meanwhile, with a splash as it is in the water (a Snorkel Zombie's as under it), heard as one coming out (`plant_water`), as it starts. It is cut off at the water's line as it comes, its ducky tube too, then swims on with no other splash. It has seaweed on its head (or its cone or bucket), its upper arm and its tube (`pvz:zombie_seaweed`, the presentation's `seaweed`), each for as long as the part shows; its saves keep it. As it gets there the original's line jumps 7 px up its body, which is not drawn; its rects still do.

**After the last wave.**

- 200 ticks after the final wave, every fully risen grave on the lawn (not only the level's own) raises one zombie, picked by the level's `graveZombies` weights, over 150 ticks. It is the graves there by then that open. None rises once the award has dropped. A grave raises its zombies on its own side.
- `graveZombies` names the zombies at their wave weights. A level that names none takes its time of day's `graveZombies` that its waves or pool bring (`Board::PickGraveRisingZombieType`, `mZombieAllowed`), and all of them if it names no zombies, as the sandboxes: Zombie, Conehead and Buckethead by day, Zombie and Conehead at night.
- A zombie comes up as its board's `riseFromGrave` has it (`Zombie::UpdateZombieRiseFromGrave`, `GetDrawPos`): its body and attack rects come up with it, less what the ground hides. `GraveView` draws the original stone and mound atlases, and `ZombieView` clips the emerging body by the presentation's `graves.zombie.clip`, the original's `DrawReanim` values. The clip is in board pixels whatever the zombie's size. A resource pack may change it.

#### 2-1

- Night lawn, 50 starting sun, six chosen packets, ten waves.
- On a first adventure, Dave says lines 201–207 before the chooser opens (`CutScene::StartLevelIntro`).
- Introduces the Newspaper Zombie on waves 6 and 10. The graves raise plain Zombies.
- The first adventure's money rules start here (see [Coins](#coins)): a first coin with the pickup arrow after wave 5, a cap on savings, and the coin advice the first time a silver or gold coin is picked up.
- Chooser warnings: on a first adventure, a bank without the Puff-shroom warns first (`SEED_CHOOSER_PUFFSHROOM_WARNING`), and a bank without a sun producer gets the night wording (`SEED_CHOOSER_NIGHT_SUN_WARNING`); see [Chooser warnings](#the-chooser).
- Award: the Sun-shroom, which leads to 2-2.

#### 2-2

- Twenty waves (flags on 10 and 20) of Zombies, Coneheads, Bucketheads, Newspaper and Flag Zombies, on 2-1's graves, which raise Zombies or Coneheads 4000:4000 after the final wave.
- On a first adventure Dave says lines 1401–1402, with `{MONEY}` and `{UPGRADE_COST}` replaced by the current coins and the price of the next seed-slot upgrade.
- Not in the original, where 2-1's savings cap keeps a first adventure below the price (`packetUpgradeTeaser`): Dave says 1401–1402 only while the next upgrade is out of reach. A player who can already afford it here (from `/money`, a Mod or the profile) is offered it instead, the first slot as from 2-3 on or the second as from 2-6 on, and one who owns both, or whom Dave no longer pitches to (declined twice), hears nothing.
- Award: the Fume-shroom, which leads to 2-3.

#### 2-3

- Ten waves of Zombies, Coneheads and Screen Door Zombies, on 2-1's graves. Introduces the Screen Door Zombie on waves 6 and 10.
- **Seed-slot offer.** On a first adventure where the player can afford the first seed-slot upgrade, owns none and has declined it fewer than twice (`CutScene::CanGetPacketUpgrade`), Dave pitches it in lines 1501–1503 (`packetUpgradeOffer`).
  - Line 1503 carries a `question` in the snapshot's `dialog` with the price and the slot count, and the Yes/No dialog answers it.
  - Yes takes the coins, adds the slot to this level's chooser at once, and continues with 1510–1511. No continues with 1520.
  - The answer and the coins after it reach the profile together in one `recordPacketUpgradeOffer`, and the offer survives saves.
  - While Dave is out, the coin bank stands beside him.
- Award: the Grave Buster.

#### 2-4

- Twenty waves (flags on 10 and 20) of Zombies, Coneheads, Pole Vaulting and Screen Door Zombies (`gZombieAllowedLevels`); no new zombie. Seven graves.
- The seed-slot pitch reuses 2-3's `packetUpgradeOffer`. The original pitches it on levels 13–24 except 15, 20 and 21.
- **Award: the Suburban Almanac** (`COIN_ALMANAC`), an `unlock` award.
  - It drops, gets the pickup arrow and shows the award page like a tool award, but adds no level tool.
  - Its `unlocks: "almanac"` records the almanac in the profile's `unlocks` when the level is won; from then on the main menu and the in-game options show the almanac (the original's level 15, `LawnApp::CanShowAlmanac`). The store and the Zen Garden work the same way with `"store"` and `"garden"` (the [3-4](#3-4) car keys, and the 5-4 watering can, not implemented yet), and a finished adventure opens all three.
  - Its `opens` labels the award page's button `VIEW_ALMANAC_BUTTON` and opens the almanac; closing an almanac opened from the award page goes on to the next level, 2-5 (`AwardScreen::StartButtonPressed`).

#### 2-5: Whack a Zombie

Zombies rise from graves and the player knocks them down with a mallet (`LawnApp::IsWhackAZombieLevel`).

**The level.**

- No starting sun and no shovel (`tools: []`). The bank is fixed: Potato Mine, Grave Buster and Cherry Bomb, ready at the start (`openingRecharge: false`); planting still recharges a packet (`SeedPacket::WasPlanted`).
- A seed put where it cannot go (on a plant, on a grave, or off a grave for the Grave Buster) is dropped with the drop sound instead of staying in hand (`Board::MouseDownWithPlant`, the `seedDropped` event).
- Every game of it opens with Dave's lines 401–406, holding the mallet, a first adventure or not (`CutScene::StartLevelIntro`, 0x43EE90). In every game, 1500 ticks after the first sun appears, the packets flash for 400 ticks or until a seed is picked (`whackTutorial`, `Challenge::WhackAZombieUpdate`).
- Items take clicks 15 px further around them and 30 more below (`Coin::MouseHitTest`): the level's gameplay `itemClickPadding`, which the server's hit test (`itemAt`, shared) reads as the client does. Elsewhere only the sun takes clicks 15 px around (its item's `clickPadding`).
- Award: the Hypno-shroom, whose ability works from 2-6.

**The rule.** The level writes `rules: {kind: "whack-a-zombie", count: 8, zombies, sun}`: eight empty waves, the plain, cone and pail zombies the groups use, and the sun item a knocked-down zombie may drop. The first wave's countdown is the level's usual `firstWaveTicks` (200). The mechanism's numbers are settings of the rule too; the base level writes none of them, a variant level may, and the rule rejects unknown keys and settings that do not fit the lawn or the waves. Where a level writes none, the original's apply (`NUMBERS` and `CHANCES` in `server/rules/whackAZombie.ts`):

| Setting | Value | Meaning |
| --- | --- | --- |
| `graves` | 9 | Graves at the start |
| `firstGraveColumn` | 3 | First column for graves, counted from 0 (column 4) |
| `refillGraves` | 5 | Graves topped up to before each later wave (at least one is added) |
| `refillTicks` | 100 | How long before the wave the graves are topped up |
| `waveTicks` | 2000 | Length of each wave |
| `spawnCutoffTicks` | 300 | No group rises when the next wave is closer than this |
| `finalGroup` | 20 | Zombies in the final group |
| `finalGroupDelayTicks` | 300 | Ticks into the last wave the final group rises |
| `riseTicks` | 50 | How long a zombie takes to rise |
| `hammerRadius` | 45 | Radius of the mallet's blow |
| `hammerDamage` | 900 | Damage of the mallet's blow |
| `chances` | `{double, triple, pail, cone}` | Chances out of 100 for each of the 6 phases |

`server/rules/whackAZombie.ts` raises the zombies as `Challenge::WhackAZombieSpawning` does, on the waves' own countdown (`wave.nextWaveAtTick`, the shared `mZombieCountDown`, which the progress meter follows); the rule's `spawnsZombies` keeps the normal wave system out.

- **Opening graves.** Nine graves from column 4 (`WhackAZombiePlaceGraves`), on random cells that have no grave or crater, strongly preferring cells without a plant; a grave put on a plant's cell kills the plant. One of them is marked special.
- **Waves.** The first wave comes after 200 ticks and the next every 2000. 100 ticks before each later wave, the graves are topped up to five, adding at least one.
- **Groups.** While the next wave is at least 300 ticks away, groups rise one after another; each wave's first group comes at once. A group is one zombie type, rising from random graves; a grave that a Grave Buster is eating raises nothing. Each zombie rises for 50 ticks and walks at a speed from 0.5 up to a cap that rises with the wave number on an ease-in curve from 1 (wave 1) towards 3 (wave 12). The gap to the next group is 100–200 ticks on wave 1, shrinking along a curve towards 30–60 on wave 12.
- **Phases.** The chances depend on the phase, (wave − 1) × 6 / 12 rounded down, so the base level's eight waves use phases 0–3:

  | Waves | Phase | Group of 2 | Group of 3 | Buckethead | Conehead |
  | --- | --- | --- | --- | --- | --- |
  | 1–2 | 0 | 0 % | 0 % | 0 % | 0 % |
  | 3–4 | 1 | 30 % | 0 % | 0 % | 0 % |
  | 5–6 | 2 | 10 % | 0 % | 0 % | 30 % |
  | 7–8 | 3 | 10 % | 0 % | 10 % | 30 % |
  | (9–10) | 4 | 15 % | 10 % | 15 % | 30 % |
  | (11+) | 5 | 18 % | 13 % | 15 % | 30 % |

  A group of three that rolls a Buckethead gets Coneheads instead.
- **Final group.** 300 ticks into the last wave, 20 Coneheads or Bucketheads rise at speeds up to 2, as many as there are graves free to raise them.
- **Announcements.** Each wave is announced 5 ticks ahead by the shared `nextWaveComing` (`Board::NextWaveComing`), whose siren here goes before the last wave.
- **Award.** No award drops before the final group has risen (the countdown is then unset). **Differs from the original:** if no zombie could rise in the final group (every grave being eaten) and none is left on the lawn, the award drops at once; the original never drops it and the level cannot end.

**The mallet.** A click on the board is the generic `boardClick` command, which goes to the rule (`Challenge::MouseDown`, `MouseDownWhackAZombie`):

- It hits the front zombie whose body overlaps a circle of 45 px around a point 20 px above the click. It passes over the player's own side: mind-controlled zombies and the player's plants.
- A zombie with a helm takes 900 to the helm only (`helmOnly` in `damageZombie`).
- Otherwise a zombie with no more than 900 health dies at once with its loot, and the cursor is cleared (`Board::ClearCursor`). Every zombie of the original dies this way; a zombie with more health only takes the blow, past its shield.
- **Not in the original:** a plant of the zombies' side under the mallet takes the same blow; the original's mallet never meets plants.
- The loot of a knocked-down zombie may be three suns instead of a coin (`Board::DropLootPiece`, rarer the more sun the player has: the roll just past the silver coin's range, up to 5000 per point of value with 200 sun or less, 3700 over 200, 3100 over 350, 2800 over 500).
- An emptied cursor is the mallet again only until the award drops; then the mallet is put away (`Challenge::ClearCursor`, the rule's `cursorCleared`; the snapshot's `extensions["whack-a-zombie"].hammer`). It disappears with the blow that kills the last zombie and cannot swing again.

**On the client**, `client/level/rules/WhackAZombieView` draws:

- the mallet cursor (`pvz:hammer` at 24 fps, restarting at 0.2 of its clip on a click, `swingTime`), hiding the system cursor under it when nothing clickable is hovered (`Board::UpdateCursor`, `UIHoverManager.setIdleCursor`);
- the blows' sounds and the POW;
- the seed bank coming down 2 px a tick once there is sun, after the intro left it above the screen (`hiddenSeedBank`).

These presentation settings are `whack-a-zombie` in `presentation/definitions/rules.json`; the generic view reads its `graveRise`.

#### 2-6

- Ten waves (the last a flag wave) of Zombies, Coneheads and Football Zombies (`gZombieAllowedLevels` for level 16), on seven graves. Introduces the [Football Zombie](#football-zombie) on waves 6 and 10.
- **Second seed-slot offer** (`packetUpgradeOffers(2)`): from level 16, a player who owns the first extra slot and can afford the second hears 1551–1553, then 1560 after Yes or 1570 after No (`CutScene::CanGetSecondPacketUpgrade`). A player who owns none still hears the first pitch.
- The [Hypno-shroom](#hypno-shroom) works from here.
- Award: the [Scaredy-shroom](#scaredy-shroom).

#### 2-7

- Twenty waves (flags on 10 and 20) of Zombies, Coneheads, Screen Door and Football Zombies (`gZombieAllowedLevels` for level 17); no new zombie.
- Eleven graves, `Board::InitLevel`'s layout for levels 17 and 19 in Steam 1096.
- 2-6's seed-slot offers.
- Award: the [Ice-shroom](#ice-shroom).

#### 2-8

- Ten waves (the last a flag wave) of Zombies, Coneheads and Dancing Zombies (`gZombieAllowedLevels` for level 18), on seven graves, with 2-6's seed-slot offers.
- Introduces the [Dancing Zombie](#dancing-zombie-and-backup-dancer): one on wave 6 and one on the last.
- Award: the [Doom-shroom](#doom-shroom).

#### 2-9

- Twenty waves (flags on 10 and 20) of Zombies, Coneheads, Screen Door and Dancing Zombies.
- The same eleven graves as 2-7 and the same seed-slot offers as 2-8. The Doom-shroom won in 2-8 is in the chooser.
- Award: the second zombie note, shown over the night lawn.

#### 2-10: night conveyor belt

- Twenty waves (flags on 10 and 20) of Zombies, Coneheads, Screen Door, Football and Dancing Zombies, at three times the points. The first wave comes at tick 100 and the first packet at tick 200; 50 starting sun.
- Thirteen graves across columns 4 to 9.
- The belt supplies Grave Buster 20, Ice-shroom 15, Doom-shroom 15, Hypno-shroom 10, Scaredy-shroom 15, Fume-shroom 15 and Puff-shroom 10. Before each draw it counts the Grave Busters in play and on the belt; when they cover the graves left, the draw leaves Grave Busters out.
- No seed-slot pitch: the original makes none on level 20.
- **Award: the Lily Pad** (25 sun, 750-tick recharge). Its almanac entry uses the pool background. A land cell refuses the aquatic packet with the original's water-only advice. It leads on to 3-1.

### Pool: 3-1 to 3-10

The pool levels are played on the day pool (`pvz:pool`, see [Boards](#boards)): six rows, the middle two water, a lawn mower in each (the Pool Cleaner in a pool row once bought), 50 starting sun, sun from the sky and the pool's music. They reuse the shared level, wave and chooser flow. 3-10 deals its packets on a belt.

- **Zombies from the pool.** After the final wave two come up out of the pool on 3-1 and 3-2, three on the others (the level's `poolZombies`; see [Zombies in water](#zombies-in-water)).
- **Seed-slot offers.** 3-2, 3-3 and 3-4 make 2-6's offers (`packetUpgradeOffers(2)`); 3-1 and 3-5 to 3-10 make none (`CutScene::StartLevelIntro`: levels 13–24 but 15, 20 and 21). After 3-1 only the placeholder 3-5 would have Dave in the original; 3-8 to 3-10 have no lines.
- **Rake.** From 3-4 on the store sells the rake, three to a purchase; a player with one left has one laid in column 8 of a random land row as the intro turns back to the lawn (see [Rake](#rake)).

#### 3-1

- Ten waves (the last a flag wave) of Zombies and Coneheads.
- On a first adventure, Dave says lines 501–505 before the chooser opens (`CutScene::StartLevelIntro`).
- On a first adventure the chooser's pool warning is `SEED_CHOOSER_LILY_WARNING` (the script's `chooserWarnings.poolWarning`), on a replay the usual `SEED_CHOOSER_POOL_WARNING` (`SeedChooserScreen::OnStartButton` on level 21). As everywhere, it comes only when the sun warning did not.
- Award: the [Squash](#squash).

#### 3-2

- Twenty waves (flags on 10 and 20) of Zombies, Coneheads, Bucketheads, Newspaper and Football Zombies.
- **The mini-games' present.** On a first adventure, once wave 6 has come, while the player has not unlocked the mini-games and none lies on the lawn, the next loot a zombie drops is the present (`pvz:present-minigames`) instead of its roll, 40 px left of where the loot would be (`Board::DropLootPiece`; the script's `loot.present`).
  - It is thrown as the level's award is and chimes (`FOLEY_SPAWN_SUN`, `FOLEY_CHIME`), gets the award's pickup arrow, drawn behind it (`Coin::Draw` draws what is attached to it before its picture), never fades, and takes clicks 20 px above where it lies, where it is drawn (`Coin::MouseHitTest`).
  - Picked up (`FOLEY_PRIZE`, with `PARTICLE_PRESENT_PICKUP`), it unlocks the mini-games at once (`Coin::Collect`): the level reports `modeUnlocked`, and the profile records `hasUnlockedMinigames`, which opens the main menu's Mini-games. Collecting the level's award picks it up too, as it does coins.
  - Opened, it flies to (35, 487) as a coin flies, a twenty-first of the way a tick. Within 15 px of there it shows `UNLOCKED_MINIGAMES` in the tall band for 500 ticks, once a game (`MESSAGE_STYLE_HINT_TALL_UNLOCKMESSAGE`), and lies there opened while that is the board's hint and shows; it is gone the tick another hint takes its place or that one runs out (`Coin::UpdateCollected`).
- Award: the [Threepeater](#threepeater).

#### 3-3

- Twenty waves (flags on 10 and 20) of Zombies, Coneheads and Snorkel Zombies. Introduces the [Snorkel Zombie](#snorkel-zombie) on waves 11 and 20.
- Award: the [Tangle Kelp](#tangle-kelp).

#### 3-4

- Thirty waves (flags on 10, 20 and 30) of Zombies, Coneheads, Pole Vaulting, Buckethead, Newspaper and Snorkel Zombies.
- **Award: Crazy Dave's car keys** (`pvz:car-keys`), an `unlock` award as the almanac is, with `FOUND_KEYS`, `KEYS` and `KEYS_DESCRIPTION`.
  - Its `unlocks: "store"` opens the store from the main menu and the chooser's Shop from 3-5 on.
  - Picked up, it is heard as `TAP2` alone (its presentation's `collectSounds`; `Coin::Collect`, where the keys drop on a first adventure alone); other awards are heard as `SEEDLIFT` and `TAP2`.
  - The award page's button is `CONTINUE_BUTTON` and opens the store (`opens: {page: "store", dialog: 301}`; `AwardScreen::StartButtonPressed`).
- **The store's opening** (`StoreScreen::SetupForIntro`):
  1. The store opens with the hatchback shut, its items away and its buttons off; the back button reads `STORE_NEXT_LEVEL_BUTTON`.
  2. Once Dave is in, he says line 301. Each line waits for a click anywhere, Space or Enter, and goes on to the next while there is one (`LawnApp::AdvanceCrazyDaveText`): 301 to 304.
  3. As he comes to 303 the hatchback opens with its sound; the car shakes over the first 115 of its 150 ticks and is then open, with its items (the store dialogue's `hatchLines`).
  4. Once the lines are over and the hatchback is open, the buttons work; his chatter comes about 700 ticks on: his last bubble stays 500, then the rest of his chatter's first wait (the store dialogue's `ambient.initialDelay`, 200) runs out. NEXT LEVEL, or Escape, leaves the store for 3-5.

#### 3-5

**Differs from the original (placeholder).** The original's 3-5 is the mini-game Big Trouble Little Zombie: a conveyor belt (Lily Pad 25, Wall-nut 15, Peashooter 25, Cherry Bomb 35), four times the points, zombies at half their size and Dave's 701–703 every game. Until it is in, 3-5 is an ordinary pool level:

- Twenty waves (flags on 10 and 20) of Zombies, Coneheads, Football and Snorkel Zombies, the original's waves and zombies; seeds chosen; sun from the sky; the pool's music; no Dave.
- Award: the [Jalapeno](#jalapeno).

#### 3-6

- Twenty waves (flags on 10 and 20) of Zombies, Coneheads, Zombonis and Bobsled Teams. Introduces the [Zomboni](#zomboni) on waves 11 and 20. The [Bobsled Team](#bobsled-team) comes down only a row a Zomboni has iced; otherwise four Zombies come in its place.
- Award: the [Spikeweed](#spikeweed).

#### 3-7

- Thirty waves (flags on 10, 20 and 30) of Zombies, Coneheads, Bucketheads, Snorkel Zombies, Zombonis and Bobsled Teams.
- Award: the [Torchwood](#torchwood).

#### 3-8

- Twenty waves (flags on 10 and 20) of Zombies, Coneheads and Dolphin Rider Zombies. Introduces the [Dolphin Rider Zombie](#dolphin-rider-zombie) on waves 11 and 20.
- Award: the [Tall-nut](#tall-nut).

#### 3-9

- Thirty waves (flags on 10, 20 and 30) of Zombies, Coneheads, Pole Vaulting Zombies, Bucketheads, Zombonis, Bobsled Teams and Dolphin Rider Zombies.
- Award: the third zombie note, shown over the day lawn, the note at (120, 117) (`AwardScreen::AwardScreen`'s page for level 30).

#### 3-10: pool conveyor belt

- Thirty waves (flags on 10, 20 and 30) of Zombies, Coneheads, Bucketheads, Snorkel Zombies, Zombonis, Bobsled Teams and Dolphin Rider Zombies, at three times the points (`Board::PickZombieWaves` on level 30).
- The first wave comes at tick 100 and the first packet at tick 200 (`Challenge::InitLevel`); 50 starting sun (`Board::InitLevel`); no sun from the sky, as on every conveyor level; 18 zombies in the street (`CutScene::PlaceStreetZombies`); the conveyor music (`Music::StartGameMusic`).
- The belt supplies Lily Pad 25, Squash 5, Threepeater 25, Tangle Kelp 5, Jalapeno 10, Spikeweed 10, Torchwood 10 and Tall-nut 10, the Lily Pad weighing less the more of it there are (see [Conveyor belt](#conveyor-belt)).
- Award: the [Sea-shroom](#sea-shroom).
- **End of the installed adventure.** On the last installed adventure level, both award-page buttons return to the main menu and show the completion dialog there. The level selector shows and opens the installed main-line level the profile's progress has reached; at the end of the chain it offers the last level for replay and keeps the next index in the profile for future levels.

### Conveyor belt

1-5, 1-10, 2-10 and 3-10 deal their packets on a belt instead of a bank (`SeedBank::UpdateConveyorBelt`, `Challenge::UpdateConveyorBelt`; `server/level/conveyor.ts`):

- The belt holds up to 10 packets, 50 px apart, entering at x = 515 and moving 1 px every 4 ticks.
- A new packet is due 400 ticks after the last, 425 with five or more on the belt, 500 with seven or more, 1000 with nine or more. Packets cost no sun.
- The draw is weighted. With more than two seed types, a seed with four or more packets on the belt has weight 1, one with three has weight 5, and the seed supplied last has half its weight.
- The Grave Buster limit (2-10) is applied before those weights.
- So is a seed's taper (`conveyorTaper`, the Lily Pad's 18 on 3-10): it weighs its weight with none of it on the lawn or the belt, down to 1 with 18 of them, in a straight line (`TodAnimateCurve`). The seed supplied last has half of that tapered weight.
- The belt stops once the level award has dropped.

### Boards

A level is played on a board (`board`) at one of the board's times of day (`time`). A board has the same layout at every time; its `times` give what differs: whether it is night, the zombies its graves raise (`graveZombies`) and the sun that falls from the sky (`skySun`).

- The front yard (`pvz:frontyard`) has a day and a night. Sun falls from the sky by day (`pvz:sun`), not at night.
- The pool (`pvz:pool`) has six rows 85 px apart (`Board::GridToPixelY`) and only a day, with sun from the sky. Rows 3 and 4 are water (`terrain`), every column of them (`Board::IsPoolSquare`), which makes them pool rows (`PLANTROW_POOL`). The water is drawn as the original draws it with 3D acceleration (`PoolEffect::PoolEffectDraw`): its base and its shading sway on a 15 by 5 mesh, with caustics drifting over them. The waves stand still while the level is paused, while an ice-shroom's freeze is on and once the zombies have won. The pool levels (see [Pool](#pool-3-1-to-3-10)) and the pool sandbox play it, with the mower of its kind in every row (see [Lawn mowers in water](#lawn-mowers-in-water)). Zombies go into the water (see [Zombies in water](#zombies-in-water)).
- 1-1 to 1-4 are played on the unsodded front yard (`pvz:frontyard-unsodded`), which has only a day. Each level lays its own sod over it: one row in 1-1, three in 1-2 and 1-3, the whole lawn in 1-4.
- A level can name its own sky sun (`skySun`), or none with `null`. Wall-nut Bowling (1-5) and the conveyor belt level (1-10) have none.
- The first sky sun falls 425 to 700 ticks into play (`Board::InitLevel`).
- Once 1-4's sod is laid, the whole lawn is drawn as one picture. **Differs from the original**, which keeps drawing the sod strip over the unsodded lawn.

#### Lawn mowers in water

- A pool row has the Pool Cleaner (`pvz:pool_cleaner`) in place of the level's lawn mower, once the player has bought it in the store (`STORE_ITEM_POOL_CLEANER`; the gameplay settings' `poolMower`). What is bought in the store from the seed chooser counts, as the original's mowers come on only after it (`CutScene::PlaceLawnItems`). A save keeps the mowers it has.
- A lawn mower sinks where 10 px behind it and its front are both over water: past x 50 in a pool row, as the original's (`LawnMower::Update`). It splashes (`zombie_entering_water`), its engine stops, and it is gone. So it takes only what is in the first column of water it comes to, in a puff (see [Zombies in water](#zombies-in-water)).
- The Pool Cleaner runs at 2.5 px a tick (a lawn mower at 3.33). It goes into water where 14 and 100 px from its left edge are both over it: from x 26 to 660 in a pool row, as the original's (`LawnMower::UpdatePool`). Going in and coming out takes 14 ticks, 28 px down and up, cut off at the water's line, with a splash each and no shadow in between. On land, in whatever row, it stays on land; a single cell of water it runs over.
- The Pool Cleaner sucks up what it meets, on land and in water, whatever that is doing (`LawnMower::MowZombie`): a zombie is gone with its loot, and nothing of it drops. **Not in the original**, whose mowers meet no plants: a hostile plant is sucked up with all of its side on its cell.
- **Differs from the original**: having sucked something up on land, its wheels go on, where the original's stand still.
- **Not in the original**, which has no other water: both rules go by the water under the mower, in any row (`/terrain`). A mowing projectile a plant fires over the ground neither sinks nor floats.

`/time` (see [Debug Console](DEBUG_CLI.md#time)) changes a level in play to another time of day of its board. The original has no such change.

- The change takes 100 ticks. The lawn, shadows, craters, the house and the music fade from the old time to the new one.
- After 50 ticks the level is at the new time:
  - At night, sleeping mushrooms wake over 70 ticks. Meanwhile their Zs stay and they stretch up and down on their base (`Plant::UpdateReanim`); then the Zs go and they play their awake animation.
  - By day, mushrooms fall asleep at once: a shot about to be fired is not fired, a hiding Scaredy-shroom comes up first and then sleeps, and a growing Sun-shroom is grown at once. A grown Sun-shroom uses its big sleeping animation (`anim_bigsleep`).
  - A Doom-shroom or Ice-shroom lights its fuse as it wakes, with its planting sound.
  - Sky sun starts or stops falling as the new time has it.
- When the change is over, the level's music (unless it has its own) and the house the zombies walk into are the new time's.
- At a time other than its own, a level shows that time's whole lawn instead of its own sod.
- Pausing holds the change, and so does losing. A save keeps the time and a change in progress.

`/terrain` (see [Debug Console](DEBUG_CLI.md#terrain)) makes cells of a level in play water or land. The original has no such change.

- Planting, graves, craters and rolling nuts go by it at once.
- A zombie standing where it is water by then goes in, and one in water where it is land comes out (`Zombie::CheckForPool`).
- A row all of whose cells are water is a pool row.
- Plants in the cell stay. One with no Lily Pad under it does not go under, nor does one on land when its Lily Pad goes.
- The background keeps the board's own water. Plants, graves and craters in the cell are drawn as those in water or on land are.
- A save keeps the terrain when it is not the board's own.

## Seeds and the seed chooser

### Seed definitions

- **Places.** Every seed has a `position`, its place in its group (`shared/content/seedGroups.ts`): 8 columns in reading order from 0, 48 places a page, unique in the group.
- **Groups**, in this order: the original seeds, each Mod's, then the hidden cards.
  - The base game's seeds are the original group, the chooser's grid (`SeedChooserScreen::GetSeedPositionInChooser`). Their places are the original's plant seed types, plants only, 0–47. The grid has five rows (places 0–39) until a seed at 40–47 (the upgrade plants) is offered, then six rows 70 px apart from y = 123 (`SeedChooserScreen::Has7Rows`). Place 48 is the Imitater's. A place no seed takes stays an empty silhouette.
  - Base seeds marked `"hidden": true` are the hidden cards: the Explode-o-nut, the two bowling nuts, every zombie seed, the grave seed, the crater seed and the rake seed.
  - A Mod's seeds are its own group, numbered from 0, never in the grid nor among the hidden cards. A Mod moves anyone's seed by writing its new `position` under its ID in its own `seeds`.
- **Kinds.** A seed's `kind` says what it puts down: `plant` (with its `placement`), `zombie` (the original's `SEED_ZOMBIE_*`) or `gridItem` (a thing of a cell: a grave, a crater or a rake). A seed puts down the plant, zombie or thing of its own ID unless its `id` names another. A new kind of seed is one more definition with its own `kind`, leaving the others as they are.
- **The grid holds plant seeds only.** With `/cheatseed`, the chooser and the almanac turn past the grid to pages for each Mod's seeds and for the hidden cards, then the same again on the zombies' side (`shared/content/chooserPages.ts`). Mods may also offer cards beyond the grid by wrapping `seedChooser.entries` (`server/seeds/seedChooser.ts`).

### Zombie and grid item seeds

These seeds are project additions (see [Teams and the Hypno-shroom](TEAMS.md)); they work on any level, through `/seed` or a level's `seedPackets`, and have no recharge.

- **Zombie seeds.** Every zombie has one, of its own ID (`pvz:normal` for the plain Zombie), but for the almanac's Ducky Tube Zombie. Costs: the plain, cone, pole vaulter, bucket, screen door and dancer ones cost what the original's do (50, 75, 75, 125, 100, 350); the Flag Zombie, Newspaper Zombie, Backup Dancer, Snorkel Zombie, Dolphin Rider Zombie, Bobsled Team and lone bobsled zombie, which the original has none for, 50, 75, 50, 75, 75, 100 and 50; the Football Zombie's and the Zomboni's 175.
  - It goes into any cell of an active row, whatever stands there, 30 px left of the cell (`Challenge::IZombiePlaceZombie`); one on the plants' side stands its `facingRightOffsetX` further.
  - **Not in the original**, which has no seed for them: the Snorkel Zombie's and the Dolphin Rider Zombie's go into water cells alone (`placement: "water"`), and are refused elsewhere without advice. `/plantanywhere` and `/zombie` still put one down on land.
  - **Not in the original**, which has no seed for it: the Bobsled Team's goes onto its side's own ice alone (`placement: "ice"`), and is refused elsewhere without advice; the team rides its sled from the start (see [Bobsled Team](#bobsled-team)). `/plantanywhere` and `/zombie` still put one down off the ice.
  - **Not in the original**, whose bobsled zombies come only as a team: the lone bobsled zombie (`pvz:bobsledder`) is one of them with no sled and no team, as each is once its team has broken up. It goes into any cell; no wave picks it, and the almanac does not show it.
  - **Not in the original**, which has none in water: over water (the test of going into it, `overWater`, at where it stands) it goes straight into it (`putInWater`), as deep as it swims and setting off there, with the splash of a zombie coming out of the pool (`plant_water`) instead of the planting sound, with its side frozen too. So does one put down by `/zombie` with a column.
  - Its packet draws the zombie at its presentation `packet` offset, scale and pose `clip` (the Pole Vaulting Zombie on `walk`, as the original's cache does).
  - A Pole Vaulting Zombie facing right vaults right, the jump mirrored across both widths; one put down on a plant's cell does not vault back.
- **Grave seed** `pvz:grave` (`"kind": "gridItem"`, 0 sun). It puts a grave in any cell of an active row the way Grave Danger's come (`Challenge::GraveDangerSpawnGraveAt`): the plants there die and the grave rises from that tick. A cell that already has a grave refuses it (`/griditem grave` still replaces one), and so does a crater, as for a level's graves (`Board::CanAddGraveStoneAt`). It is the zombies' own; a packet of the plants' side gives the grave `team: "plants"`, and the zombies that rise from it after the last wave are on that side too.
- **Crater seed** `pvz:crater` (`"kind": "gridItem"`, its crater's `ticks` 18000). It puts a crater in any cell of an active row except one with a crater or a grave, the plants there dying. It is the plants' own (`seedTeam`); a packet of the zombies' side turns the crater's picture round. See [Craters](#craters).
- **Rake seed** `pvz:rake` (`"kind": "gridItem"`, 0 sun). **Not in the original**, whose rakes come from the store alone. It puts a rake in any land cell of an active row without one, beside any plant, grave or crater there; water refuses it (`cell-needs-soil`) and so does a rake (`cell-occupied`), both without advice. The rake is a level's rake in every way (see [Rake](#rake)) and uses none of the player's. It is the plants' own; a packet of the zombies' side gives it `team: "zombies"`: turned round within its cell, it is set off by the plants' side's zombies and draws only those into its row.

### Bank size and when the chooser opens

- A level's `conveyor` gives a belt and its `seedPackets` a fixed bank, `null` an empty slot. Otherwise the bank follows the original (`Board::InitLevel`): it takes every available seed when they fit, and the chooser opens when there are more.
- Slots are `settings.seedBank.baseSlots` (6) plus the seed-slot upgrades bought, capped at `maxSlots` (10) and at the number of available seeds (`Board::GetNumSeedsInBank`); a level started with `/cheatseed` on counts every upgrade as bought. An open chooser keeps its slots when fewer cards are offered later (`/cheatseed` turned off). Levels list no slot count or candidate pool.
- The client builds `maxSlots` packets up front, so a slot bought during the intro only shows one more.
- `server/seeds/seedChooser.ts` supplies the grid, validates the choices and the confirmation, and saves their order and opening recharges.
- A bank lists its slots in order, an empty one as `null`. While choosing, the chosen packets come one after another, and taking one out moves the rest up. `finishSeedChoice` starts the level and leaves the unchosen slots empty, which only happens when Let's Rock starts with fewer cards than slots: under `/cheatseed`, or with every card offered chosen once it is turned off; a short bank from an older save gets its empty slots back when loaded.
- An empty slot draws nothing and cannot be picked; `/seed` fills any slot or replaces its packet.
- A seed's opening recharge (`initialCooldownTicks`) applies when the level starts: a 5000-tick seed starts at 3500 and a 3000-tick one at 2000, as in the original; a level with `openingRecharge: false` starts them ready.

### The chooser

- **Shovel.** The shovel's bank follows the seed bank's width (`Board::GetSeedBankExtraWidth`): x = 456 for up to six slots, 516 for seven, 532 for eight, 568 for nine and 609 for ten. It stays hidden while seeds are chosen and shows once the intro is over.
- **Preview zombies.** A board with water has one Ducky Tube Zombie in the street besides those of its waves, in no share of the street's slots (`CutScene::PlaceStreetZombies`; the settings' `poolPreview`). On a board with water none stands in the street's first column, nor a Pole Vaulting Zombie in its second (its presentation's `previewBlockedCells` with `water`). First one of each zombie that stands there whatever its share takes its place (the Zomboni; its gameplay definition's `streetFirst`), then the others by their shares, each at least one, the first ones counted in them too. One with no cell left for it stands in the middle one (`CutScene::CanZombieGoInGridSpot`, `FindPlaceForStreetZombies`). Their tooltips reuse the shared button and tooltip controls and the presentation's localized `nameKey`, stay within the preview area, and hide once the choice is confirmed, the game is paused or a dialog is open. Once the player has the almanac (`unlocks.almanac`), a preview zombie listed in it (matched by `nameKey`) adds "click to view" to its tooltip; clicked, it plays the tap and opens the almanac's zombie page on its entry over the paused level, and Close returns to the chooser (`SeedChooserScreen::MouseDown`, `AlmanacDialog::ShowZombie`).
- **Almanac and Shop buttons.** The original buttons appear at (560, 572) and (680, 572) once the almanac and the store are unlocked. The store opened from the chooser says "Go back".
- **Warnings.** Before the level starts, the chooser warns as the level script's `chooserWarnings` lists, in order (`SeedChooserScreen::OnStartButton`); then, without a sun producer in the bank, it gives the sun warning (`SEED_CHOOSER_SUN_WARNING`, or the script's `sunWarning`); then, if it did not and the board has water, without an aquatic plant in the bank (a seed planted in water: `placement`), it gives the pool's (`SEED_CHOOSER_POOL_WARNING`, or the script's `poolWarning`), owned or not; then, for each upgrade plant chosen without the plant it goes onto, `SEED_CHOOSER_UPGRADE_WARNING` naming both (`SeedChooserScreen::CheckSeedUpgrade`). Choosing to repick at any warning stops the start.
- **Drawing order.** Chooser cards and their pictures are drawn in reading order, each over the one before, as `SeedChooserScreen::Draw` and `SeedBank::Draw` go left to right. `LevelSeedChooser` places each seed at its position, leaving the places of locked seeds empty, rather than by preview image indices, and runs its presentation on the shared clock.
- **Mouse wheel.** The wheel over the level turns the chooser's pages while it is out (`/cheatseed`'s pages). The level root listens for it, because a node of its own listening for any mouse event would take every press over it (`NodeEventProcessor._handleMouseDown`), such as the Menu button's. Mods may restyle the page buttons (`LevelSeedChooser.pageTurners`) and wrap `LevelView.attachSeedChooser` to add to every chooser.
- To test the chooser, start a level with `/cheatseed` on: every seed is offered, more than the slots, so the chooser opens on any level without a fixed bank or a conveyor.

### Repick

`/repick` (`startRepick`) chooses the bank again during play, while the level stands still. It is a project addition, not available on conveyor levels or without a bank.

**On the server.**

- A repick and the pause are two separate states. A pause also stops the chooser, and the player ends it; a repick stops only the level, and its Let's Rock ends it; both can hold at once. To the board they are one: what the client shows and allows on the lawn goes by `levelStandsStill(snapshot)`, never by `paused` or `repick` alone.
- The bank's cards stay chosen, closed up over empty slots, with Survival's repick recharges (`CutScene::IsSurvivalRepick`): a card chosen again takes its old packet's recharge back, and any other is ready (`SeedPacket::SetPacketType`). No chooser warning is given.
- While `choosing`, the bank keeps `repick` (its size, whether the level had opened the chooser, and the packets it held); the server runs no gameplay ticks and refuses everything but the choice (`choosing-seeds`). A slot bought meanwhile waits for the next level.
- After a repick's Let's Rock, `finishSeedChoice` marks it `confirmed`, and the level keeps standing still until the client, its chooser lifted out and the bank back in place, sends `finishRepick`, which puts the bank back to the level's own, chosen or dealt.
- A repick is never saved (`SeedRepick` keeps the bank from before it). A save made during one holds that bank, or, once confirmed, the bank chosen, with the chooser state the level had, and loads into play. The client part holds none either: its frame is the server's world as the save holds it (`IntegratedGameServer.savedSnapshot`, from the same `savedSeedBank` as the save), so loading shows no chooser.

**On the client.**

- The client drops the chooser in and lifts it out on its own ticks (`LevelSeedChooser.repickTick`) without moving the camera.
- The bank moves to its choosing place at x = 0 as the chooser drops, and back to 10 as it lifts (`SEED_BANK_OFFSET_X`, `SEED_BANK_OFFSET_X_END`; 25 ticks each way, on the original's slide times, `SEED_CHOOSER_SLIDE` in `LevelSeedChooser`). The chooser's cards resting in the bank ride with it (`setBankShift`).
- Meanwhile the bank is lifted into the HUD right under the chooser, with the level award's layer under the bank (over the lawn's entities, the coins and the award, which would otherwise come between the bank and the chooser's cards in it; over the chooser it would hide them); then it goes back under the entities.
- Space leaves a repick alone, as it does the intro's chooser, while the menu still opens (`LevelController.isRepicking`).
- The repick hides the Almanac and Shop buttons and the shovel, pauses the music (`LevelAudioPresenter.holdMusic`, which the pause menu's resume leaves paused), stands the lawn's animations still, and builds a chooser the first time on a level that opened none.

## Plants

### Plant table

Costs and recharges are the seed definitions' `sunCost` and `cooldownTicks`; the opening recharge is `initialCooldownTicks`. Every plant has 300 health except the nuts (4000).

| Plant | Sun | Recharge | Opening recharge | Notes |
| --- | --- | --- | --- | --- |
| Peashooter | 100 | 750 | — | Peas of 20 every 136–150 ticks |
| Sunflower | 50 | 750 | — | 25-sun sun about every 2350–2500 ticks |
| Cherry Bomb | 150 | 5000 | 3500 | 100-tick fuse; 1800 within 115 px, one row each way; burns |
| Wall-nut | 50 | 3000 | 2000 | 4000 health |
| Potato Mine | 25 | 3000 | 2000 | Arms after 1500 ticks; 1800 within 60 px in its row |
| Snow Pea | 175 | 750 | — | Peas of 20 that chill for 1000 ticks |
| Chomper | 150 | 750 | — | Chews for 4000 ticks |
| Repeater | 200 | 750 | — | Two peas a shot |
| Puff-shroom | 0 | 750 | — | Night; range 230 px |
| Sun-shroom | 25 | 750 | — | Night; small sun, then grows |
| Fume-shroom | 75 | 750 | — | Night; 20 to every zombie within 340 px |
| Grave Buster | 75 | 750 | — | Planted on graves only |
| Hypno-shroom | 75 | 3000 | 2000 | Night; mind control |
| Scaredy-shroom | 25 | 750 | — | Night; hides from near zombies |
| Ice-shroom | 75 | 5000 | 3500 | Night; freezes every hostile zombie |
| Doom-shroom | 125 | 5000 | 3500 | Night; 1800 within 250 px, three rows each way; crater |
| Lily Pad | 25 | 750 | — | Water only |
| Squash | 50 | 3000 | 2000 | Leaps on the first zombie near it: 1800 to all it lands on |
| Threepeater | 325 | 750 | — | Peas of 20 in three rows every 136–150 ticks |
| Tangle Kelp | 25 | 3000 | 2000 | Water only; drags the first zombie that touches it under |
| Jalapeno | 125 | 5000 | 3500 | 100-tick fuse; burns its whole row |
| Spikeweed | 100 | 750 | — | Ground only; 20 to every zombie on it, every 101 ticks |
| Torchwood | 175 | 750 | — | Peas through it become fire peas of 40; a Snow Pea's becomes a pea |
| Tall-nut | 125 | 3000 | 2000 | 8000 health; cannot be vaulted over |
| Gatling Pea (store) | 250 | 5000 | 3500 | On a Repeater only; four peas a shot |
| Twin Sunflower (store) | 150 | 5000 | 3500 | On a Sunflower only; two suns at a time |
| Explode-o-nut (hidden) | 150 | 3000 | 2000 | Blows up as it dies: 1800 within 90 px, one row each way |
| Bowling Wall-nut, Explode-o-nut (hidden) | 0 | 0 | — | Wall-nut Bowling's rolling nuts |

### Shared rules

- **Sleep.** A night plant (`nocturnal`, the mushrooms) on a lawn that is not at night sleeps (`Plant::mIsAsleep`, `Plant.asleep`, the server's one test of a plant asleep): it does nothing, the count to its next shot or sun waits, its blink waits, and zombies eat it as any plant, even one whose awake form they would leave alone. One put down asleep blends from its awake pose into its sleep over 0.2 seconds, its Zs there at once (`Plant::PlantInitialize`'s `SetSleeping`, `StartBlend(20)`); one there as the level opens or loads is asleep from the start.
- **Lit fuses stay awake.** A Doom-shroom or Ice-shroom whose fuse is lit does not fall asleep, even when the time turns to day.
- **Shots leave a puff at the mouth** (`Plant::Fire`): the Scaredy-shroom's `PARTICLE_PUFFSHROOM_MUZZLE` at 27 and 13 from the shot's corner, the Puff-shroom's at 18 and 13, the Snow Pea's `PARTICLE_SNOWPEA_PUFF` at 8 and 13, drawn just over the row's lawn mowers. This is the plant presentation's `muzzle`, placed where `projectileFired` says the shot set off.
- **Shots hit from where they stood as the tick began** (`Projectile::mX`, `GetProjectileRect`): a shot moves, then hits what its rect overlaps at that place, in whole pixels; a lawn mower set off looks there too, before it moves. A homing shot hits its target only once its own y lies between the target's top and bottom.
- **Producers on the zombies' side** (the Sunflower, the Sun-shroom) make no sun. Each time they would, they take what that sun is worth (25, or a small Sun-shroom's 15) from the player's bank, down to 0 (the `sunDrained` event), glowing as they would and flashing the sun counter red with the buzzer. **Not in the original**, where plants have no side (see [Teams and the Hypno-shroom](TEAMS.md)).
- **Saves.** Ability states such as the Sun-shroom's growth and the Grave Buster's progress are saved.
- **Almanac and level share their look.** Installed plants use their level animations in the almanac, with the same body coordinates, scale and shadow.

### Puff-shroom

- 0 sun, 750-tick recharge. Sleeps by day.
- It is put down at a random offset in its cell, the original's x = −5…4 and y = −3…2, kept in its position, and has a centred half-size night shadow.
- It attacks zombies within 230 px beyond its attack origin. Its spores expire at age 75, before reaching anything further (its own `overrides` of the spore projectile).
- It uses the existing shooting, damage and save systems.

### Sun-shroom

- 25 sun. Awarded by 2-1, so available from 2-2. Sleeps by day, and asleep it neither grows nor produces.
- While small it drops 15-sun small sun at half scale. After 12000 awake ticks it grows through the 100-tick `anim_grow`, producing nothing meanwhile, and then drops normal 25-sun sun.

### Fume-shroom

- 75 sun. Awarded by 2-2, so available from 2-3.
- It fires every 136–150 ticks after a 50-tick windup, dealing 20 to every zombie within 340 px of its attack origin in its row.
- The fumes pass a shield: a zombie's shield takes the damage and its body still takes it in full (`hitsShieldAndBody`).
- The fume cloud appears 35 ticks into the shot.

### Grave Buster

- 75 sun. Awarded by 2-3, so available from 2-4.
- It can only be planted on a grave, otherwise with the original's advice, and only on one of the other side: a plants' Grave Buster on the zombies' graves, a zombies' one on the plants' side's. On a grave of its own side it is refused (`cell-has-own-grave`) without advice.
- Zombies can eat it, but the shovel cannot dig it.
- It lands for 47–70 ticks (`anim_land` at the body's random 10–15 fps), then eats for 400 ticks, sinking 30 px while the stone is eaten from the top, and finally removes itself and its grave.
- **Loot.** It drops a loot piece at 12 times a plain zombie's chances (`DropLootPiece` at factor 12) only when it ate a grave and is on the plants' side. **Not in the original**: only `/plant` puts one where there is no grave, and the original's drops one even then.

### Hypno-shroom

Awarded by 2-5; its ability works from 2-6. See [Teams and the Hypno-shroom](TEAMS.md) for the full rules.

- A hostile zombie that chews an awake Hypno-shroom comes over to its side at that chew (the plant's `mindControl`, the `mindControlled` event). The plant is gone at once.
- The zombie walks right, at a speed of its kind picked as it stops eating, and is tinted (128, 64, 192) together with the parts it drops (`entityTint`). Chewing other zombies, it uses the soft chomp sound.
- If it was the last zombie against the player, it drops the level award.
- **Differs from the original:** a zombie both mind-controlled and chilled or frozen is drawn halfway to the chill's blue, (102, 70, 224). The original draws it purple: one chilled before it eats a Hypno-shroom stays chilled, though a mind-controlled one is never chilled anew (`Zombie::CanBeChilled`).
- **Not in the original:** a plant that bites an awake hostile Hypno-shroom (a Chomper) comes over the same way, tinted too, and does not swallow it: its bite goes on as one that missed.
- Particles turn by their spin the original's way (`TodScaleRotateTransformMatrix` on the Y-down screen), so the mind-control rays point out of their ring.

### Scaredy-shroom

- `pvz:scaredyshroom`: 25 sun, 750-tick recharge. Awarded by 2-6. Sleeps by day.
- It shoots spores along the whole row every 136–150 ticks after a 25-tick windup.
- **Fright** (`Plant::UpdateScaredyShroom`): while the body of a hostile zombie that is not dead or dying is within 120 px of its corner plus (0, 20), on its row or the next, it goes down (`anim_scared`, 130 ticks), stays down (`anim_scaredidle`), and comes up once none is near (`anim_grow` at 7–12 fps, 84–143 ticks). It finishes a shot it has begun first.
- It holds its shots the whole time it is down or rising, and shoots a whole cadence after it is up.

### Ice-shroom

- `pvz:iceshroom`: 75 sun, 5000-tick recharge starting at 3500. Awarded by 2-7.
- **Asleep** by day it is eaten as any plant.
- **Awake**, its fuse (`fuse`) burns 100 ticks, during which zombies chew it without harm; then it freezes and is gone. The fuse's `freeze` (`Plant::IceZombies`) plays `FOLEY_FROZEN` and shows `PARTICLE_ICE_TRAP` over everything from its middle: its snowflakes and its IceFlash, a cyan flash over the whole screen (a `fullScreen` emitter; the `plantFroze` event, the plant presentation's `freeze` and `freezeSounds`).
- **Effect on zombies.** Every zombie hostile to it, off the screen too, is chilled for 2000 ticks, frozen for 400–600 (300–400 if it was chilled or frozen already, 300 in water), and takes 20 damage past its shield (`Zombie::HitIceTrap`).
  - A zombie dying or rising from a grave is spared.
  - A zombie its type keeps from the ice is only chilled (`unfreezable`; the Pole Vaulting Zombie's `["airborne"]`, in mid-vault; `Zombie::CanBeFrozen`).
  - A type that is `unchillable` takes neither a Snow Pea's chill nor the ice (`server/combat/cold.ts`).
- **A frozen zombie** (`frozenTicks`, the snapshot's `frozen`) neither moves nor eats; a headless one goes on dying. Its body stands still (`zombiePace` 0) while what it carries goes on. It is drawn blue in a block of ice: `IMAGE_ICETRAP2` behind it and `IMAGE_ICETRAP` over it at (46, 92) (the presentation's `iceTrap`, `IceTrapView`).
- **Thaw.** The ice breaks off with `PARTICLE_ICE_TRAP_RELEASE` at (75, 106) when it runs out, the zombie acting again on that tick, or when the zombie dies in it (the `iceReleased` event). A mowed or burned zombie loses it without the effect.
- The board keeps the side frozen for 300 ticks (`LevelState.iceTrap`, `Board::mIceTrapCounter`, saved and in the snapshot), for what waits on it: a zombie at the water's edge, the pool's waves and the zombies that come up out of the pool (see [Zombies in water](#zombies-in-water)), and in the original those from the sky, not in yet.
- **Not in the original:** a zombies' Ice-shroom freezes the plants' side, its plants too (see [Teams and the Hypno-shroom](TEAMS.md)). Of the plants, the Cherry Bomb, the Ice-shroom, the Doom-shroom, the bowling nuts, the Jalapeno, the Grave Buster, a Potato Mine that is rising, a Squash that has found something and a Tangle Kelp that has grabbed something are `unfreezable` and only chilled. A Lily Pad in water, and a plant in water with no Lily Pad under it, are frozen as a zombie there: for 300 ticks, and drawn without its block of ice, which breaks off all the same. One on a Lily Pad is frozen as on land. The Lily Pad, the Spikeweed and the Tangle Kelp are drawn without it on land too (`iceTrap: false`).

### Doom-shroom

- `pvz:doomshroom`: 125 sun, 5000-tick recharge starting at 3500. Awarded by 2-8.
- A night plant whose blast burns zombies to ash; `unfreezable`.
- It idles as any plant (10–15 fps, also off the board). Awake, it goes down with its fuse lit: its animation's `fuse` state plays `explode` at 23 fps as it is planted (`Plant::UpdateDoomShroom`).
- The fuse burns 100 ticks, the three parts of its head shaking by up to 1, 2 and 2 px each tick (`Reanimation::SetShakeOverride`; the plant presentation's `shake`, drawn by `ReanimPlayer.setTrackOffset`).
- It then deals 1800 within 250 px, three rows each way, and leaves a [crater](#craters) in its cell for 18000 ticks (`fuse.crater`).

### Craters

- A crater (`pvz:crater`; `shared/content/craters.ts`, `server/gridItems/craters.ts`) is a grid item. No plant can go in its cell, of either side (`cell-has-crater`, `ADVICE_PLANT_NOT_ON_CRATER`), nor a grave; a zombie seed can.
- It counts its `ticks` down during play, is drawn worn below 9000 and fading over its last 25 (`CraterView`, the day's or the night's picture), and is gone at 0.
- In a pool's water it is the water crater, the day's or the night's picture, fresh or worn (`IMAGE_CRATER_WATER_DAY`, `_NIGHT`), floating as the plants there do. A plant refused there gets `ADVICE_CANT_PLANT_THERE`.
- Its `team` only turns its picture round.
- The crater seed's packet draws it as the Beghouled crater button does (0.46 at (4, 17), `SEED_BEGHOULED_BUTTON_CRATER`'s `IMAGE_SEEDS` cel). In the almanac (with `/cheatseed`) the crater card shows the crater on the day ground where it lies relative to a plant in the level (its presentation `cell`).

### Rake

- A rake (`pvz:rake`; `shared/content/rakes.ts`, `server/gridItems/rakes.ts`, `RakeView`) is a grid item. It lies in its cell beside any plant, grave or crater there, and plants still go into that cell.
- **The store's rakes** (`Board::PlaceRake`, 0x40EE20). From 3-4 on the store sells it for 20 (`StoreScreen::GetItemCost`, 0x49B1A0), three to a purchase (`StoreScreen::PurchaseItem` sets 3, 0x49B84D), sold out while any is left. The gameplay settings' `rakeItem` names that item.
  - A player with one left has one laid in column 8 (`mGridX` 7) of a land row of the first five, picked at random with equal weights (not a pool row, never the sixth row), on a level zombies walk into from the right (`Board::StageHasZombieWalkInFromRight`): not one whose rule raises its own zombies (Whack-a-Zombie), nor one without waves (the sandboxes).
  - Laying it uses one up (`mPurchases--`): the level says so (`purchaseUsed`), and the app takes it off the profile (the menu API's `usePurchase`).
  - It is laid with the lawn's things (`CutScene::PlaceLawnItems`, 0x43EC40; `placeLawnItems`): on a level with a seed chooser as its seeds are confirmed, one bought from the chooser's store too, so a level left in its chooser uses none; on one without, as the level starts, as in the original. It shows from then on, through the pan back to the lawn and Ready, Set, Plant. A level left during the pan has used it, as the original takes it off as it lays it.
  - **Differs from the original**: with a seed chooser it is laid about 240 ms early, at Let's Rock (`confirmSeeds`), where the original lays it as the pan back starts (`TimePanLeftStart`, 240 ms after `CutScene::EndSeedChooser`).
  - **Differs from the original**: only a profile that lists the rake gets one. Without a profile no list of the store's items comes, which elsewhere counts every item as bought, and no rake is laid.
  - Vasebreaker's rake left of its vases, and Beghouled and Bobsled Bonanza having none, are for modes not installed.
- **Drawing a zombie in** (`Board::PickRowForNewZombie`, 0x411130). Until a zombie comes into its row, a zombie coming on without a row of its own (a wave's) goes into the rake's row if that row takes it, and the row counts as picked; the rake then waits for it. A rake of the plants' side draws the zombies' side's. **Differs from the original**: the rows counted for that pick are those that take this zombie, where the original counts those that took the zombie picked before. **Not in the original**, which has a rake at most: with several, the first still waiting for its first zombie draws it.
- **Set off** (`GridItem::UpdateRake`, 0x453380; `GridItem::RakeFindZombie`, 0x4532A0), each tick before the plants and the zombies (`Board::UpdateGridItems`), by the first zombie on its row whose body (`Zombie::GetZombieRect`) comes over the 63 px from its cell's left, or touches them: one of the other side, standing on the ground and not dying (`EffectedByDamage(1)`), and not a Bobsled Team with its sled. It swings up with `FOLEY_SWING`, once: set off, it is set off no more.
- **The blow.** On the 33rd tick after it is set off (the swing's `ShouldTriggerTimedEvent(0.8)`: its 8 frames at 20 a second, added up in floats, reach 0.79999977 on the 32nd), the first zombie then over it, if any, takes 1800 (`TakeDamage(1800, 0)`, a helm or shield first) with `FOLEY_BONK`. The rake goes 200 ticks after it was set off.
- **Drawn** as `REANIM_RAKE` 20 px right of its cell's corner, held on its first frame, lying in the grass, on the grave stones' layer at offset 9 (`Board::CreateRakeReanim`); set off, it plays once at 20 frames a second and holds its last frame (`REANIM_PLAY_ONCE_AND_HOLD`). No shadow.
- A save keeps it as it is, waiting or swinging (`state`, `ticks`).
- The rake seed's packet and its almanac card (with `/cheatseed`) draw it as laid, 0.4 at (22, 2) in the packet. A zombies' side one is turned round within its cell (its presentation's `mirrorX`, 60).

### Lily Pad

- 25 sun, 750-tick recharge, water only (`placement: "water"`). Awarded by 2-10.
- Only the pool has water. A land cell refuses the Lily Pad with `ADVICE_LILYPAD_ON_WATER`. A water cell with a plant in it refuses it with no advice: `Board::MouseDownWithPlant` gives an aquatic seed advice only off the water. The seed chooser marks aquatic seeds not recommended on a board without water.
- It lies under the cell's own plant (`layer: "under"`). Any land plant goes onto it, and on water only onto it (`ADVICE_PLANT_NOT_ON_WATER`). The Potato Mine goes neither onto water nor onto a Lily Pad (`needsSoil`, `ADVICE_POTATO_MINE_ON_LILY`), nor does the Spikeweed, in its own words. A crater on water refuses every plant with `ADVICE_CANT_PLANT_THERE`.
- The plant on it is on top whatever their slots: zombies eat it first, projectiles hit it first and the shovel digs it up first. Eaten or dug up, it leaves the Lily Pad, which is eaten or dug up only once it is gone. **Not in the original**: under a plant of the zombies' side, the shovel digs up a Lily Pad of the player's, and the plant on it goes under (see [Teams and the Hypno-shroom](TEAMS.md#the-shovel)).
- **Not in the original**, which has plants of one side alone: a plant goes only onto a Lily Pad of its own side. One of the other side's holds its cell, with no advice.
- **Not in the original**, where nothing takes a pad from under a plant: in water, a pad that goes takes the plants on it under the same tick (`server/plants/drowning.ts`, `plantDrowned`), whatever took it: spores, a bite or a mower (a blast takes what is on it as well). They are gone without going off, with one splash each as a zombie going into the water makes. A pad on land takes nothing, nor does a plant put in water without one (`/plant`) go under.
- For its first 100 ticks in play, zombies chew it without hurting it (`inedibleTicks`, `STATE_LILYPAD_INVULNERABLE`).
- A plant put down in water, onto a Lily Pad too, splashes (`plantingpool`, `plant_water`); the Lily Pad's splash is 15 px lower (`plantingEffectY`).
- It is drawn 25 px lower than a plant's place (`PlantDrawHeightOffset`), with no shadow. What stands in water floats, the plant on it with its shadow too: up to 2 px down and up every 200 ticks of play, each row against the one beside it and each column an eighth of a turn on. The planting preview over a water cell floats the same way, while the plant in hand does not. **Differs from the original**: a sleeping mushroom's Zs float with it, where the original's are an animation of their own that stays still.
- Its almanac entry uses the pool background with the pool's water over it, 145 px up (`AlmanacDialog::DrawPlants`), where it floats by its own time.

### Squash

- 50 sun, 3000-tick recharge starting at 2000, 300 health. Awarded by 3-1.
- Each tick it looks for something to leap on (`Plant::FindSquashTarget`, `squash`): the nearest zombie with its head, on its row, no more than 70 px from its attack rect (20 to 65 from its corner), 110 for one eating. Behind the rect it takes only one that still touches it, or a Football Zombie, a Pole Vaulting Zombie or a swimming Dolphin Rider Zombie within 60 (`squash.behind` of the zombie's definition, `Zombie.squashBehind`). One that holds its pole it takes only once it is within 20 of the Squash's back; none in the air.
- Finding one, it looks its way for 80 ticks (`squash_hmm`, `squashLooked`) and crouches for 45. It then looks again, for the same one first, and leaps on where that will be 30 ticks on (`Zombie::ZombieTargetLeadX`): one that eats, is frozen or stands, where it is; a chilled one, at four tenths of its speed. With nothing in reach it leaps where it looked.
- It rises for 50 ticks, up over where it comes down for the last 20, and falls for 10. 5 ticks into the fall it crushes every zombie its attack rect is over (`Plant::DoSquashDamage`): 1800 off a shield and what is behind it both, leaving no body. A Football Zombie is crushed from 20 px further (`squash.margin`). It then lies there for 100 ticks, with a shake, a thump (`gargantuar_thump`) and dust (`dust_squash`), and is gone.
- Once it has found something, zombies chew it without hurting it and no ice holds it (it is only chilled); the shovel still digs it up. From its leap on it is no plant of the lawn's any more (`Plant::NotOnGround`, the state `airborne`): nothing bites, hits or digs it up, and its cell is free. A save keeps it in mid-leap.
- It is drawn among the row's projectiles from its leap on, its shadow staying on the ground.
- Over water it goes at once as it comes down, with a splash (`REANIM_SPLASH`, `splat` and `zombiesplash`), and the Lily Pad it leapt from stays. **Differs from the original**, which goes by the cell its corner is over, the last column's for all past it, and so splashes on the pool's deck: here it is where its middle comes down.
- **Not in the original**, which has no squash on the zombies' side: one there is mirrored, and leaps on the plants' zombies. Hostile plants it leaps on too, and crushes (see [Teams and the Hypno-shroom](TEAMS.md)).
- A plant it crushes on land lies there flat for 500 ticks, as one a Zomboni crushes (see [Zomboni](#zomboni)). The Imp and the Digger Zombie, which it finds by rules of their own, are not in yet; a Dolphin Rider Zombie it passes over but swimming (see [Dolphin Rider Zombie](#dolphin-rider-zombie)).

### Threepeater

- 325 sun, 750-tick recharge, 300 health. Awarded by 3-2.
- It is a shooter of its own kind (`Threepeater`), on the Peashooter's rhythm (`Plant::LaunchThreepeater`). With a target ahead in its row or in a row next to it, all three heads shoot: the bottom head the row below, the middle one its own and the top one the row above, whether that row has a target or not. A head whose row is off the lawn or not one of the level's `activeRows` holds still (`Board::RowCanHaveZombies`), and a target there does not set the others off. The pool's rows count as any other.
- The peas leave together, 34 ticks after the heads start, all from one place (45 and 10 from the plant's corner), each doing 20.
- A pea for a row next to its own is on that row from the start and hits nothing in another. It slants there as it flies along (`MOTION_THREEPEATER`): 3 px in its first tick and 0.97 of that each tick after, 100 px in all, on the pool too, whose rows are 85 apart.
- A blink is one head's, any of the three (`Plant::DoBlink`).
- **Differs from the original:** a slanting pea's shadow goes from the ground of the plant's row to the ground of its own. The original puts it 80 px off where the pea slants 100: 20 px off all the way on a board of rows 100 apart, and on the pool's, 85 apart, from 5 px as it leaves to 20; too high for a pea going up and too low for one going down.

### Tangle Kelp

- 25 sun, 3000-tick recharge starting at 2000, 300 health, water only. Awarded by 3-3. A land cell refuses it in its own words (`ADVICE_TANGLEKELP_ON_WATER`, the seed's `needsWater`).
- Each tick it looks for a zombie on its row, in water (going in or coming out of it too), with its head, that touches its cell (80 px wide, `kelp`), and grabs the leftmost (`Plant::UpdateTanglekelp`): with `floop`, its vines on the zombie (`anim_grab`) and a splash there. 50 ticks on it drags the zombie under, 1 px a tick, with another splash. 80 ticks on it splashes itself, at 1.3 times the size, and at 100 both are gone, the zombie with its loot (`DieWithLoot`).
- A zombie it holds swims on meanwhile, and is hit and killed as any other. It bites nothing new: one that was eating goes on chewing till it is dragged under, hurting nothing. Mowers neither are set off by it nor take it, and Potato Mines, Chompers, Squashes and other kelps leave it alone (`Zombie::IsTangleKelpTarget`, `Plant.holding`). Frozen, it does not sink, and goes all the same. Killed meanwhile, it falls, and the kelp goes on to its end.
- However the kelp goes while it holds a zombie (dug up, blown up, shot), the zombie goes with it, with its loot (`Plant::Die`, `removed`).
- Zombies go over it: they neither bite it nor vault over it (`Zombie::CanTargetPlant`). **Not in the original**, whose kelp is in water alone: on land (`/plant`, `/terrain`) they eat it and vault over it, and a hostile Chomper bites it, as a Spikeweed in water.
- It is drawn 24 px low, without a shadow. Its packet, the plant in hand and its preview show it without the water round it (`anim_idle_aquarium`, `packet.layers`). **Not in the original**, whose kelp is never on land: one there (`/plant`, `/terrain`) is drawn so too. The vines go down with the zombie's body, cut off at the water's line. Dragged under, its ducky tube and the hand on it are cut off as well (`Zombie::ReanimReenableClipping`), and the foam of one without a tube is gone.
- **Differs from the original**: a zombie dragged under that reaches the water's left end goes on down, where the original's comes up again. A Pole Vaulting Zombie it holds does not jump, as a Dolphin Rider Zombie it holds does not (`Zombie::IsTangleKelpTarget`).
- **Not in the original**, which has no kelp on the zombies' side: one there grabs the plants' zombies. Hostile plants in water (a Lily Pad, or one planted there) it grabs too, half a cell further ahead (`targeting.plantReach`): they go on as they were, and go under where a zombie starts to (`drownPlant`), heard as a zombie it drags under is (`plant_water`), or as the kelp goes before that (see [Teams and the Hypno-shroom](TEAMS.md)). A Chomper does not bite a hostile one, as zombies do not; anything else reaches it as any plant. Holding something it is not frozen.
- **Not in the original**, whose Football Zombies and dancers never go into water: the vines lie 12 px further right on the former and 11 px further left on the latter (`grabbed`), on their bodies.
- It reaches a Snorkel Zombie under the water (`targeting.submerged`), and holds it 43 px left of and 55 px below where it stands (`grabbed`). It holds a Dolphin Rider Zombie riding its dolphin 20 px left of and 37 px below where it stands (`grabbed`, riding alone).

### Jalapeno

- 125 sun, 5000-tick recharge starting at 3500, 300 health. Awarded by 3-5.
- It goes down with its fuse lit, as the Cherry Bomb does: 100 ticks, shaking by a pixel, chewed without harm; `unfreezable`.
- Its whole row then burns (`Plant::BurnRow`, `fire`), but for what lies wholly off the board's right. A zombie is first rid of its chill and its ice, which does not break off (`Zombie::RemoveColdEffects`), then burned with 1800 as by a [burning blast](#animation-chill-and-burning): dying, in the air or rising too, whatever it wears. Graves and craters stay, and it counts towards no achievement.
- 12 flames stand along the row from x 10 to 760, over what is in it, each at 0.9–1.1 of its width and 0.7–1.3 of its pace, turned round or not (`Board::DoFwoosh`, `client/level/BoardFires.ts`). They burn 50 ticks and go out from the left over the next 50. One countdown goes for the whole board: another jalapeno starts it over, and lights its own row anew. The board shakes by (3, -4).
- **Not in the original**, which has no jalapeno on the zombies' side: one there burns the plants' zombies and destroys the plants of its row, as any [blast on plants](TEAMS.md#plant-targets-projectiles-and-blasts) does. Its own side it neither burns nor thaws. Its flames go out from the right. The original's Jalapeno Zombie, whose fire goes out from the left as all do, is to light its own the same way.
- It melts the other side's ice in its row in 20 ticks (`Board::mIceTimer`, `fire.iceTicks`; see [Zomboni](#zomboni)). The ladders it burns and Dr. Zomboss's ball of ice are not in yet.

### Spikeweed

- 100 sun, 750-tick recharge, 300 health. Awarded by 3-6.
- It goes only on the ground, neither on water nor on a Lily Pad (`PLANTING_NEEDS_GROUND`, `ADVICE_PLANTING_NEEDS_GROUND`). The cell it goes into is picked 15 px above the pointer (`Board::OffsetYForPlanting`).
- A zombie whose body comes onto its attack rect (20 to 50 from its corner, in its row) sets off an attack (`Plant::UpdateSpikeweed`, `spikes`). 25 ticks in, every zombie on it then takes 20, and 100 ticks in it is over. The tick after, it looks again, so a zombie that stays on it is struck every 101 ticks. The attack rect touching a body sets it off; only one on it by a pixel is struck.
- Its damage goes past a shield to the helm, then the body (`DAMAGE_BYPASSES_SHIELD`). It strikes a zombie that has lost its head and walks on, but none dying, rising or in the air.
- Zombies walk over it: they neither bite it nor, holding a pole, vault over it (`Zombie::CanTargetPlant`, `Plant.troddenOn`). The only ones that bite it are in water, where only a cheat plants it. Most bite it from out of its reach; a Football Zombie bites from just within it.
- It has no shadow. It lies 15 px low: 12 in the bottom row's first seven columns, 1 in the last two on a six-row board, and not at all in water, where it floats (`PlantDrawHeightOffset`, `SpikeweedView.riseAt`). The attack is heard as a throw, and its blow as a splat.
- **Not in the original**, which has no spikeweed on the zombies' side: one there strikes the plants' zombies, and whatever plant of the other side is on it (a rolling nut). A Chomper does not bite a hostile one, as zombies do not; blasts, thrown shots, fumes, mowers and nuts reach it as any plant.
- It pops a Zomboni's tires, and is gone with them (see [Zomboni](#zomboni)). The Catapult Zombie, whose tires it pops too, and the Gargantuar, which smashes it, are not in yet.

### Torchwood

- 175 sun, 750-tick recharge, 300 health. Awarded by 3-7. No cold reaches it (`unchillable`).
- Before the projectiles move each tick, one of its row at least 10 px into its flame (50 to 80 from its corner, `torch`) becomes what its definition's `lit` names (`Plant::UpdateTorchwood`): a pea a fire pea (`firepea`), a Snow Pea's a pea (`throw`). It stays the same entity in its slot and flies on as it did, one of the Threepeater's slanting to the row too. A torchwood lights one once, by its column (`litColumn`): the pea a Snow Pea's became, only the next does. A fire pea stays one.
- A pea flying along its row hits nothing once it would be more than 10 px into the flame 40 px further on, of a torchwood that has not lit it (`Projectile::PeaAboutToHitTorchwood`). One slanting does.
- A fire pea (`pvz:fire_pea`, `FirePea`) deals 40 and reaches 30 px. What it hits is rid of its chill and its ice, which does not break off, and takes the 40 on its shield and behind it both. It is heard as `ignite` alone, whatever it wears, with a flame where it hit (`REANIM_JALAPENO_FIRE` from a quarter in, at 0.7 by 0.4).
- Its splash takes a third, 13, off each other within 100 px of its back in its row, less each past three of them, for 40 in all and no less than 1 each (`Projectile::DoSplashDamage`). It rids none of those of its cold.
- A zombie that is `fireproof`, or holds a shield that is (the screen door), it only hits as any pea, the shield first, and splashes nothing (`Zombie::IsFireResistant`). Another's splash passes it by as well.
- **Differs from the original:** the trail of the Snow Pea's shot fades where it was turned, where the original's is gone at once.
- **Not in the original**, whose projectiles are all the plants': a torchwood lights its own side's alone, its flame mirrored on the zombies' side, and none thrown or homing over it. A hostile plant a fire pea hits is rid of its cold too. What a plant has its own way of the pea it fires (`shooter.projectile`) goes as it is lit.
- The Zomboni is fireproof. The Catapult Zombie, which is too, the Ladder Zombie's ladder, and the fog it lights up are not in yet.

### Tall-nut

- 125 sun, 3000-tick recharge starting at 2000, 8000 health. Awarded by 3-8.
- It is a Wall-nut of its own kind (`TallNut`): zombies chew it as they do a Wall-nut, and it cracks under two thirds of its health and under a third, crumbling 32 px higher (`Plant::AnimateNuts`). It blinks twice or thrice, 7:3. Under a third of its health it blinks no more (`Plant::DoBlink`).
- A Pole Vaulting Zombie whose attack in the air meets it between 0.6 and 0.7 of its jump is stopped (`Zombie::UpdateZombiePolevaulter`, `Plant.blocksVault`): with a bonk and `PARTICLE_TALL_NUT_BLOCK`, it is at once on its walk at the nut, 30 px up, and comes down a pixel a tick. The first plant met counts, in slot order, and of plants stacked the top one.
- **Not in the original**, whose Pole Vaulting Zombie never goes into water: stopped in water, only its body is 30 px up, as the original's Dolphin Rider Zombie has it (`Zombie::UpdateZombieDolphinRider`). It goes down again a pixel a tick, eating nothing meanwhile, without a splash.
- It stops a Dolphin Rider Zombie's dolphin in its jump too (see [Dolphin Rider Zombie](#dolphin-rider-zombie)). The Pogo Zombie, which it stops as well, is not in yet.

### Sea-shroom

- `pvz:seashroom`: 0 sun, 3000-tick recharge starting at 2000, 300 health, water only (`ADVICE_SEASHROOM_ON_WATER` on land). Awarded by 3-10.
- A Puff-shroom of the water: a night plant, so it sleeps on the day pool. Awake, it fires spores every 136–150 ticks after a 29-tick windup, at what is within 230 px beyond 60 px from its corner (`Plant::GetPlantAttackRect`); the spores leave 45 and 63 from its corner and go at age 75 (`Plant::Fire`'s `MOTION_PUFF`). It has no puff at its mouth.
- It is put down at a random offset in its cell as the Puff-shroom is (x −5…4, y −3…2), drawn 28 px low (`PlantDrawHeightOffset`), floats as what stands in water does, and has no shadow (`Plant::DrawShadow`).
- **Differs from the original**: its almanac entry shows the night pool's ground without the night pool's moving water over it, which the original draws with 3D acceleration (`AlmanacDialog::DrawPlants`).

### Upgrade plants: Gatling Pea and Twin Sunflower

The store sells both, for $5,000 each, once it opens (3-4's car keys); bought, each is the player's seed and the chooser offers it in its sixth row (places 40 and 41). The seed definition's `upgrade` says what each goes onto.

- **Only onto the plant it upgrades** (`Plant::IsUpgradableTo`, `Board::CanPlantAt`): the Gatling Pea onto a Repeater, the Twin Sunflower onto a Sunflower, with a Lily Pad under it or not. Anywhere else it is refused (`PLANTING_NEEDS_UPGRADE`) with `ADVICE_ONLY_ON_REPEATERS` or `ADVICE_ONLY_ON_SUNFLOWER`, once a game. Planted, it replaces that plant, which is gone at once (`Board::MouseDownWithPlant`, `Plant::Die`); the new plant is whole, whatever the old one had left.
- **Its packet waits for one on the lawn** (`Board::PlantingRequirementsMet`): with no Repeater (Sunflower) planted, the packet is gray, its tooltip says `REQUIRES_REPEATER` (`REQUIRES_SUNFLOWER`), and clicking it buzzes and says `ADVICE_PLANT_NEEDS_REPEATER` (`ADVICE_PLANT_NEEDS_SUNFLOWER`) in the long hint, 1500 ticks, once a game (`SeedPacket::MouseDown`, `MESSAGE_STYLE_HINT_LONG`). `/plantanywhere`, as the original's easy planting cheat, lifts both rules.
- **Packets.** A 5000-tick recharge starting at 3500 (`SeedPacket::SetPacketType`), drawn on the upgrades' packet (`SeedPacket::DrawSeedPacket`) in the bank, the chooser, the almanac and the store.
- **Not in the original**, whose plants are of one side: an upgrade goes only onto a plant of its own side, and its packet waits for one of its packet's side.

#### Gatling Pea

- `pvz:gatlingpea`: 250 sun, 300 health. On the Repeater's rhythm (every 136–150 ticks, the first 0–150 after it is planted), with a target ahead, it fires once: a 100-tick firing (`anim_shooting` at 38 fps) whose four peas of 20 leave as 68, 51, 35 and 18 of it are left, 32, 49, 65 and 82 ticks after it starts (`Plant::FindTargetAndFire`, `Plant::UpdateShooting`; the shooter's `firesAt`).
- Its peas leave 10 px further forward than a Repeater's (`Plant::Fire`: 34 from its head, the Repeater's 24). It has no stem: its head rides its body's `anim_idle`, which gives its mouth too (`Plant::GetPeaHeadOffset`).
- It counts as a pea shooter for Don't Pea in the Pool.

#### Twin Sunflower

- `pvz:twinsunflower`: 150 sun, 300 health. On the Sunflower's rhythm (the first 300–1250 ticks after it is planted, then every 2350–2500), it throws two suns of 25 at a time, heard once (`Plant::UpdateProductionPlant`; the producer's `count`).
- It blinks with either of its faces (`Plant::DoBlink`: `anim_blink` or `anim_blink2`).
- On the zombies' side it takes what both suns are worth (50) from the player's bank.

### Bowling nuts

Wall-nut Bowling's rules are in [1-5](#1-5-wall-nut-bowling).

- `pvz:bowling-wallnut` and `pvz:bowling-explodenut` are plants and seeds of their own, configured in the gameplay and presentation JSON. Only the Wall-nut's art is reused; the plain Wall-nut takes no part in bowling.
- Their kind is `bowlingnut` (`BowlingNut` on the server, `BowlingNutView` on the client), whose fields `direction` and `hits` are the way it rolls and the strikes so far.
- Their `bowling` must give the attack rect `attack` (`Plant::GetPlantAttackRect`). `bounceSpeed` (2), `damage` (1800), `helmDamage` (900) and `shieldDamage` (400) take `Plant::UpdateBowling`'s values unless a plant gives its own. `bouncedBreaks` lists the shields a full strike breaks through after a bounce (the plain nut's `["door"]`) and is empty unless given.
- A nut strikes the leftmost hostile zombie or plant its attack rect reaches, a zombie that has lost its head too (`Plant::FindTargetZombie`).
- The explosive nut goes off at the first touch and deals no strike of its own.
- **Not in the original**, whose nuts roll on a lawn alone: as its middle comes over a water cell without a Lily Pad of either side, a nut goes under with a splash, the explosive one without going off (`server/plants/drowning.ts`).
- The settings are checked by exact keys as the content loads, not when a nut is planted.
- A nut rolls by the `ground` of its body layer's rolling clip (`wallnut_roll`'s `_ground`), with the same `groundStep` zombies walk by (`Reanimation::GetTrackVelocity`). It goes in whole pixels (`Plant::mX`), what is left of one dropped each tick: two or three a tick.
- Rolling down a row, a nut is drawn with the row above (`BowlingNutView.drawnRow`, `Plant::UpdateBowling`). Its rolling sound when put down (`SOUND_BOWLING` in `Board::MouseDownWithPlant`) is the nut's own `plantedSounds`.
- Flags: `occupiesCell: false` makes a moving plant hold no cell and be nothing to bite; `low: true` makes a low plant that hostile projectiles fly over (see [Teams and the Hypno-shroom](TEAMS.md)); the presentation's `layer: "projectile"` draws a rolling nut on its row's projectile layer (`Plant::CalcRenderOrder` on bowling levels).

## Zombies

### Zombie table

From `mods/pvz-base/gameplay/definitions/zombies.json`. Health is the body's; armor is listed separately. Speeds are `speedPerTick` ranges. "House edge" is the x at which a zombie reaches the house (`boardEdgeX`).

| Zombie | Health | Armor | Speed | Points | Weight | From wave | House edge | Seed cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Zombie | 270 | — | 0.23–0.37 | 1 | 4000 | 1 | −100 | 50 |
| Flag Zombie | 270 | — | 0.45 | 1 | 0 | flag waves | −100 | 50 |
| Conehead Zombie | 270 | cone 370 | 0.23–0.37 | 2 | 4000 | 1 | −100 | 75 |
| Pole Vaulting Zombie | 500 | — | runs 0.66–0.68, then 0.23–0.37 | 2 | 2000 | 5 | −150 | 75 |
| Buckethead Zombie | 270 | bucket 1100 | 0.23–0.37 | 4 | 3000 | 1 | −100 | 125 |
| Newspaper Zombie | 270 | newspaper 150 | 0.23–0.37, then 0.89–0.91 | 2 | 1000 | 1 | −100 | 75 |
| Screen Door Zombie | 270 | screen door 1100 | 0.23–0.37 | 4 | 3500 | 5 | −100 | 100 |
| Football Zombie | 270 | football helmet 1400 | 0.66–0.68 | 7 | 2000 | 5 | −175 | 175 |
| Dancing Zombie | 500 | — | 0.45 | 5 | 1000 | 5 | −130 | 350 |
| Backup Dancer | 270 | — | 0.45 | 1 | 0 | called up only | −130 | 50 |
| Ducky Tube Zombie | 270 | — | 0.23–0.37 | 1 | 0 | the almanac and the preview only | −100 | — |
| Snorkel Zombie | 270 | — | 0.66–0.68, under water 0.3 | 3 | 2000 | 10 | −130 | 75 |
| Zomboni | 1350 | — | 0.25 down to 0.10, by where it is | 7 | 2000 | 10 | −175 | 175 |
| Bobsled Team | 270 each | sled 300 | 0.6 with its sled, then 0.23–0.37 | 3 | 2000 | 10 | −100 | 100 |
| Lone bobsled zombie | 270 | — | 0.23–0.37 | 3 | 0 | its seed only | −100 | 50 |
| Dolphin Rider Zombie | 500 | — | 0.89–0.91 with its dolphin, swimming 0.23–0.37, out 0.89–0.91 | 3 | 1500 | 10 | −100 | 75 |

A zombie looks for something to eat on every 4th tick of its age, every 8th while chilled (`bite.cadenceTicks`, `Zombie::CheckIfPreyCaught`):

- It looks only with its head on. A zombie without one goes on eating or walking as it was.
- It looks for an enemy zombie first, then a plant. Its attack rect reaches from where it stood as the tick began, in whole pixels (`Zombie::mX`), and takes the first plant in slot order that it overlaps by 20. Of plants stacked on one cell it takes the top one (`Board::GetTopPlantAt`): the cell's own plant over a Lily Pad under it, and of two alike the one in the higher slot. It takes none of the others while the top one stands, whether its attack rect reaches that one or not (`Zombie::CanTargetPlant`): it walks on over a Lily Pad to a Puff-shroom that stands to the left on it.
- Finding one, it starts eating in that tick and bites it at once, for 4 (`bite.damage`). An awake Hypno-shroom is bitten without harm.
- Finding nothing while it eats, it stops and walks on from the next tick. Between the ticks it looks on, it goes on as it was.
- At each chew of its eat clip it looks again for the plant it chews, which flashes (`Zombie::AnimateChewSound`). A Wall-nut's crumbs (its `chewParticle`) come out 37 px right of and 40 px below where the zombie stands, as much lower as its body is drawn down rising or in water (`Zombie::AnimateChewEffect`, mBodyY), and the zombie's presentation's `chewOffset` further (the Snorkel Zombie's and the Dolphin Rider Zombie's 7 px left and 70 px down).

### Armor

- Zombies have the original's two armor slots: the **helm** (`mHelmType`: cone 370, bucket 1100, football helmet 1400) and the **shield** (`mShieldType`: newspaper 150, screen door 1100), each written `{type, health}`. A zombie may wear both.
- Damage follows `Zombie::TakeDamage`: the shield first, then the helm, then the body.
- A chilling hit that the shield absorbs, even one that exactly breaks it, does not chill the zombie. A shield counts 0.2 towards a wave's health. The Fume-shroom's fumes and blasts take both it and what is behind it in full (`DAMAGE_HITS_SHIELD_AND_BODY`).
- A helm or a shield that runs out sends `zombieHelmDropped` or `zombieShieldDropped`. A mowed zombie drops whatever it wears first (`Zombie::MowDown`).

### Animation, chill and burning

- The gameplay `animation` gives each clip's frames, the walk's ground track and the frames that mark bites and the fall; `from` takes another zombie's clips. `vault` describes the Pole Vaulting Zombie's run, jump and landing.
- A projectile's `chillTicks` halves a zombie's animation, walk and bites, as the original's `ApplyAnimRate` does. A jump on a clip whose ground stands still goes on at its own rate, which `UpdateAnimSpeed` leaves as it is (`Zombie.chillSlows`): the Snorkel Zombie's jump into the water and the Dolphin Rider Zombie's two jumps.
- Burning blasts (`burn: true`: the Cherry Bomb, the Explode-o-nut and its bowling version, the Doom-shroom; and the Jalapeno's fire) char a zombie whose body has less health than the blast into `pvz:zombie_charred`; a tougher one only takes the damage. One falling, mowed, in the air or coming up out of the ground is taken out at once, with its loot and no charred remains (`Zombie::ApplyBurn`'s `DieWithLoot`). A headless zombie turns black and stands for 300 ticks instead, without its shadow, as charred remains have none; the original's `Zombie::HasShadow` keeps it (see the README's [Bug Fixes](../README.md#bug-fixes)).
- A zombie a lawn mower runs over is drawn into it by `pvz:lawnmowered_zombie`'s `locator` track, at its size, and its shadow stays where it stood (`Zombie::HasShadow`). Its body sets off from where it was drawn. The original's `Zombie::UpdateReanim` loses the body's own offset as it is mowed, so its zombie first jumps 14 px left, a dancer about 20 (see the README's [Bug Fixes](../README.md#bug-fixes)).
- New combat animations are registered in the `exports` of `tools/pvz/anim-defs.json`. `npm run build:content -- --pak /path/to/main.pak` converts them into `mods/pvz-base/assets/` and repacks the built-in ZIP, leaving the authored gameplay and presentation tables as they are.

### Walking on after eating

Every zombie that stops eating sets off as `StartWalkAnim` does (`Zombie.walkAgain`; also after its vault and out of the Newspaper Zombie's gasp):

- its speed is picked again (`PickRandomSpeed`, `Zombie.pickSpeed`, which also gives it its first);
- then its walk clip (`Rand(2)`, `walk2Chance`). The Flag Zombie's variant is fixed at 0, so it always takes `anim_walk2`.

This is why the original's `mVelX = 0.17` for a mind-controlled zombie never shows: the zombie picks its speed again as it stops eating the Hypno-shroom.

### Zombies in water

- Any zombie goes into water. **Not in the original**, where only the Zombie, the Flag Zombie, the Conehead and the Buckethead (and later zombies of the pool) can (`Zombie::ZombieTypeCanGoInPool`). Waves send only those down a pool row, as the original's do (see [Waves](#waves)), so it matters for zombies put there in other ways: by a zombie seed or `/zombie`.
- It goes in where both x + 45 and x + 75 are over water cells of its row and x is below 680 (`Zombie::CheckForPool`), with a splash (`pvz:splash` at four fifths of its size, `pvz:plantingpool`, and one of `plant_water` and `zombie_entering_water`). It goes down a pixel a tick, walking on, to 40 px (times its `scale`). There it sets off again as after eating (`StartWalkAnim`): its speed is picked again and, if its animation has a `swim`, it swims on it without picking a walk.
- Past the water's left end (x at most −6), it sets off walking again with a splash (`plant_water`) and comes up a pixel a tick.
- While it goes in or comes out it does not eat (`Zombie::CheckIfPreyCaught`). Out of the water it reaches no plant in water (`Zombie::CanTargetPlant`): on the pool's deck it walks past a Lily Pad its bite already reaches.
- With its side frozen by an Ice-shroom, a zombie that reaches the water is frozen at its edge for as long as the board's freeze, chilled for 2000 ticks (`ApplyChill(true)`), and goes in once its ice is gone.
- In water its body is drawn as far down as it has sunk and cut off at the water's line (`Zombie::GetDrawPos`, `DrawReanim`). **Differs from the original**, whose line goes by each body's own offset: it is one height over the board for every zombie, 120 px below where it stands, from as it goes in until it is out, for the Football Zombie drawn 16 px up and the Pole Vaulting Zombie drawn 11 px up too. Its body and attack rects come down as far and lose 7 px less than that, or as much while it eats, so a swimming zombie's body is 82 px high. It has no shadow (`Zombie::HasShadow`).
- The Zombie, the Flag Zombie, the Conehead, the Buckethead and the Screen Door Zombie can wear a ducky tube (`tube`), and swim on `anim_swim` with one. Each wears it or not from where it comes on: in a pool row (`Zombie::LoadPlainZombieReanim`), or on the water of another row, put down there by a seed or `/zombie` or coming up out of a grave. The tube, the hand on it and the water round it are drawn whole over the water's line, the water also untinted and unlit (`SetupWaterTrack`). On land one with a tube walks, eats and dies as one without; its fall has no tube to show. **Not in the original**: water in a row that is not a pool row.
- The others, and these without their tube, go in on their walk, the Football Zombie on its run, with the plain swimmer's foam round them once all the way in (as a swimmer with a tube has its swim), drawn whole and untinted at the water's line (`water`), and the Football Zombie's dust no longer comes up under its feet. The Football Zombie's foam is twice as wide, as tall, about its own middle (`water.foamWidth`). **Not in the original**, which never lets them into water.
- **Differs from the original**: a zombie with a tube, once all the way in, eats in water as it swims (`swimEat`): on its eat without its legs, with the tube's in-water picture and the swim's foam. The foam changes at the swim's pace and stays where it is on average under the tube (`madeClips` in `tools/pvz/anim-defs.json`). The original eats there on its plain eat with the water's line 7 px higher, and no foam. As it eats, its line stays where it is, as does that of a zombie without a tube; the rects of both still lose the 7 px (`Zombie::GetZombieRect`).
- **Not in the original**: the Screen Door Zombie's door and the Newspaper Zombie's newspaper have foam of their own in water, under their middle, while they are worn and the body has its foam (`shield.waterFoam`). A projectile's splat on either is drawn as far lower as the body sits in the water, so that it stays on the shield. On the body or a helm it splats as the original's does on its swimmers.
- **Not in the original**: the Pole Vaulting Zombie jumps in water as the original's Dolphin Rider Zombie does (`Zombie::UpdateZombieDolphinRider`). It jumps only once all the way in and not coming out, so it runs past a lily pad in the last column. It is heard leaving the water as it does (`plant_water`, at 0.36 of its jump: `vault.water`), without a splash, and steps on no grass. As its feet come down into the water (0.74 of its jump: `vault.water`) it splashes where it lands as the Dolphin Rider Zombie's dolphin comes down, unless it lands off the water: half as wide again as `Zombie::PoolSplash`, with `zombie_entering_water`, its droplets where a zombie's splash has them and the splash 18.5 px nearer its back than about them. Its foam goes along with its leg (`water.vaultTrack`) until it leaves the water and again once it is back in it; there is none between.
- **Not in the original**: a Dancing Zombie or Backup Dancer that is all the way into the water, or comes out of it, does not set off again as the others do (`Zombie.walkAgainAtWater`): it moonwalks and dances on as the beat has it.
- A zombie's head that drops in water flies off as the pool's (`pvz:zombieheadpool`, `Zombie::DropHead`): it meets no ground and is gone after 50 ticks, fading over the last 10 of them as it comes down to the water. **Not in the original**: the Newspaper Zombie's head and glasses, its own effect, do so as well (`pvz:zombienewspaperheadpool`, made by `tools/pvz/particles.py` as the plain head's pool version is of it: no ground, 50 frames, fading; the glasses, which fly off faster, take 70). An arm that drops in water has no particle, only its sound (`Zombie::SetupReanimForLostArm`).
- **Not in the original**: the Screen Door Zombie swims holding its door. The original's `anim_swim` has no door, nor the arms and hand that hold it, as the original never lets it into water; those tracks are made for its swim from its walk, each where it is against the body at the walk's frame of the same step (`madeTracks` in `tools/pvz/anim-defs.json`).
- One that dies in water sinks on `anim_waterdeath` where it has one and swims (its death roll is still drawn), its tube under the water's line, and fades out as it ends (`mZombieFade` 10). Whatever it dies on, its fall is not heard in water (`Zombie::UpdateDeath`), and its foam, but what its clip has, is gone as it starts to die.
- A burning blast takes a zombie in water out at once, with its loot and no charred remains (`Zombie::ApplyBurn`'s `DieWithLoot`).
- An Ice-shroom freezes a zombie in water for 300 ticks (`waterTicks`), cold already or not, without a draw (`Zombie::HitIceTrap`). It is drawn without its block of ice (`Zombie::DrawIceTrap`), which breaks off as on land all the same. **Not in the original**: the foam of one without a tube stands still with it, as a swim's does.
- A lawn mower does not flatten a zombie in water: it goes in a puff, gone at once with its loot (`Zombie::MowDown`). In a pool row a zombie that goes so, on the deck too, drops neither its head and arm nor what it wears.
- A lobbed projectile comes down 40 px lower in a pool row before it hits a zombie, on the deck too (`Projectile::CheckForCollision`). **Not in the original**, which has no other water: it does over a water cell of any other row as well. A plant there is hit as on land.
- 200 ticks after the final wave, zombies come up out of the pool rows (`Board::SpawnZombiesFromPool`): as many as the level's `poolZombies`, three unless it gives them, in cells of columns 6–9, each in its own, planted or not. Each is picked by the level's `graveZombies` weights and comes up as one out of a grave in water does, with seaweed on it, over 50 ticks (`Zombie::RiseFromGrave`), with the splash of one coming out of the pool.
  - None comes up once the award has dropped, nor if the board keeps the zombies' side frozen then, and none later.
  - 3-1 and 3-2 have two, as the original's levels 21, 22, 31 and 32; the others three. `/raisezombies` raises as many.
  - **Not in the original**, whose pool has no graves and opens none: the graves open as well.
- A zombie a Tangle Kelp drags under sinks 1 px a tick wherever it has got to (`Zombie::DragUnder`, the `poolHeight` `under`; see [Tangle Kelp](#tangle-kelp)).
- A Squash leaps on a zombie in water as on one on land, and goes with a splash (see [Squash](#squash)).
- The Snorkel Zombie goes into the water and out of it in its own way, and swims under it (see [Snorkel Zombie](#snorkel-zombie)).
- A Bobsled Team with its sled goes into the water and out of it as one (see [Bobsled Team](#bobsled-team)).
- The Dolphin Rider Zombie goes into the water and out of it in its own way, riding its dolphin or swimming without it (see [Dolphin Rider Zombie](#dolphin-rider-zombie)).

### Newspaper Zombie

- Introduced in 2-1, on waves 6 and 10.
- Its newspaper (a shield) absorbs 150 damage. When it is gone, the zombie gasps for 163 ticks on its 8 fps clip, standing, then walks on enraged at 0.89–0.91 on its own walk. Chill also slows the gasp.
- It roars only with its head on and at most ten zombies of the zombies' side with their heads, not dying, on the lawn (`Board::CountZombiesOnScreen`).

### Screen Door Zombie

- `pvz:screendoor`. Introduced in 2-3, on waves 6 and 10; costs 4 points at weight 3500 from wave 5.
- Its 1100-health door is a shield: `Board::TotalZombiesHealthInWave` counts it at 0.2f; it falls without the newspaper's rip when the zombie dies (`DropShield(1U)`); and a mowed zombie drops it first (`Zombie::MowDown`). While it holds it, no fire pea burns it (`fireproof`, see [Torchwood](#torchwood)).

### Football Zombie

- `pvz:football`. Introduced in 2-6, on waves 6 and 10; costs 7 points at weight 2000 from wave 5; reaches the house at x = −175.
- 270 health under a 1400-health `football` helm. Its hair is hidden until the helm drops; the helm is dented below 2/3 and 1/3, makes the plastic hit sound and drops as `PARTICLE_ZOMBIE_HELMET`. A bowled nut striking it makes no sound.
- It runs at 0.66–0.68 on its own walk, eats at 36 fps, and falls at a fixed 24 fps (down at 0.52 of the clip).
- It drops its own head and hand (`IMAGE_ZOMBIEFOOTBALLHEAD`, from `zombie_football_leftarm_hand`).
- It is drawn 16 px higher (`GetDrawPos`), its shadow 41 px ahead (11 behind when it walks right), and its walk kicks up `PARTICLE_DUST_FOOT` under its feet at 0.03 and 0.61 of the clip, just below it (`Zombie::UpdateZombieWalking`; the zombie presentation's `steps`).
- Its hidden zombie seed costs 175.

### Dancing Zombie and Backup Dancer

The dancers are the zombies with a `dance`, of the `dancer` kind (`Dancer`, `server/zombies/Dancer.ts`). The Dancing Zombie (`pvz:dancer`) leads (`dance.lead`); the Backup Dancers (`pvz:backup_dancer`) it calls up form its troupe.

**Size.** Their art is a quarter larger than the other zombies', and the original draws both at 0.8 (`Zombie::mScaleZombie`) about the point (30, 120) of their Reanim. The base has that 0.8 in its converted art instead (`tools/pvz/oversized.py`): their images are shrunk to 0.8, and their Reanims' frames, ground tracks with them, are moved and scaled to match, so they are drawn at 1 where the original draws them. Turned round, they are drawn 6 px further left than other zombies (their presentation's `turnedOffsetX`), as the original's 0.8 puts them. Their shadows are as large as the other zombies', where the original puts them, and a lawn mower draws them in as it does other zombies, up to 6 px from the original's path at 0.8. The Dancing Zombie is drawn above the other zombies of its row (its presentation's `renderOffset` 4), so its head shows over its Backup Dancers'.

**Entrance.**

- The leader enters moonwalking for 300–311 ticks (its `moonwalk` clip, at its own 24 fps, moving by its ground track counted the way it goes, the body drawn facing backwards).
- The original's starting speed has no effect: `ZombieInitialize`'s `mVelX = 0.5` goes nowhere, because the moonwalk's `_ground` runs backwards and `UpdateAnimSpeed` sets no rate for a clip whose ground distance is below 1e-6. So:
  - a chill does not slow the moonwalk; the leader is only tinted (`Dancer.chillSlows`);
  - a leader frozen in its moonwalk keeps the rate of 0 `HitIceTrap` gave it, and once thawed stands still until its moonwalk time is through (`RemoveIceTrap`'s `UpdateAnimSpeed`; `Dancer.count`); the moonwalk's time does not run while it is frozen.
- A plant in its way ends the moonwalk without being bitten (`Zombie::EatPlant`).
- A leader that stops eating during its moonwalk (an enemy zombie in its way) walks on its walk clip until its moonwalk time is through, facing the way it goes. The original draws it turned round all that while, and for one frame even when that time is already up, since it stops eating after its dance has been updated (`Zombie::UpdatePlaying`; see the README's [Bug Fixes](../README.md#bug-fixes)).
- It then snaps its fingers (`point`), its speed picked as it does, and as the snap ends calls up its `backup` into each place of its `troupe`: a row above and a row below, and 100 px behind and ahead in its own row (turned round on the plants' side). No dancer is called up into a row zombies do not walk, nor where it would be over water (as a zombie there goes into it). **Differs from the original**, which keeps them off a whole pool row: a place on a pool row's deck has its dancer, and a leader in water calls up those on dry ground.
- Each Backup Dancer comes up out of the ground over 150 ticks, standing still and untouchable as a grave's zombie is (`riseTicks`), with `PARTICLE_DANCER_RISE` and the rumble (`dancerCalledUp`, the backup's `dance.rise` presentation). One on the plants' side has its dirt come up under its feet, where its shadow is, turned round with it (`riseDirt`); the original leaves it where a hostile one's is.
- The leader holds the pose for 200 ticks.

**Music.** The first snap starts the disco music when at most 15 zombies are about (`dancerSnapped`, `FOLEY_DANCER`). It stops once no dancer with its head is dancing, by the client's `frame` handler. It pauses with the game and stops as the level ends (`FOLEYFLAGS_MUTE_ON_PAUSE`: `pauseWithGame`, `pauseGameSounds`, `stopGameSounds`).

**The beat.** After the hold, every dancer on the lawn goes by one shared beat (`DANCE_BEAT`, `Zombie::GetDancerFrame`): a cycle of 23 beats of 20 ticks each.

| Beats | What the dancers do |
| --- | --- |
| 1–12 | Walk, at the rate their speed gives |
| 13 | Raise the arm, from 0.6 of the `raise` clip |
| 14–19 | Stand with the arm up |
| 20–23 | Raise it again from the start of the clip, standing |

- **Differs from the original:** the beat is counted in the level's ticks. The original counts the app's updates (`mAppCounter`), which go on while the game is paused, so pausing could steer the dance; here the beat keeps to the level and its saves.
- From beat to beat a dancer's body blends over 0.1 s (`PlayZombieReanim`'s 10 ticks), and into its other clips over 0.2 s as any zombie's does (`DancerView.bodyBlend`).

**The troupe moves together.** It stands still while any of it eats or is frozen, and goes at a chilled one's pace, the others untinted, while any of it is chilled (`Zombie::ZombieNotWalking`, `IsMovingAtChilledSpeed`).

**Calling up again.** A leader with its head that is missing some of its troupe waits 100 ticks, then calls them up again on the beat its arm goes up, if it is left of x = 700 (`resummon`, without the music; on the plants' side, as far from the right edge).

**Sides.**

- The dancers a leader calls up are on its side and mind-controlled as it is. They count against no wave (`Board::TotalZombiesHealthInWave` leaves out one with a leader).
- A mind-controlled leader empties its troupe's places and calls up its own. Those it let go keep it as their leader (`mRelatedZombieID`, which `StartMindControlled` leaves them), so they still stand and go slowed with it and its new troupe.
- A Backup Dancer that is mind-controlled leaves its troupe.
- A mind-controlled Dancing Zombie, not a Backup Dancer, earns Disco is Undead (`mind-controlled`; see [Achievements](ACHIEVEMENTS.md)).

**After eating.** A dancer that stops eating walks on with its walk clip whatever phase of the dance it is on (`Zombie::StopEating`'s `StartWalkAnim`), until the beat brings the next phase (`UpdateZombieDancer` plays a phase's clip only as its phase changes). On a beat it stands on, it walks in place at its raised arm's 18 fps (`UpdateAnimSpeed`'s `mOriginalAnimRate`).

**Spotlight.** Its snapshot's `own` carries its phase and age (`Dancer.snapshotOwn`, read by `DancerView`).

- A leader past its first snap stands in its spotlight (`DancePresentation.spotlight`: `IMAGE_SPOTLIGHT2` under it and `IMAGE_SPOTLIGHT` over it at 4×), in one of five colours that change every 100 ticks once it is 700 ticks old.
- Mowed, or burned where it stands without its head, it shines on whatever phase it was in (`DrawDancerReanim` leaves out only the moonwalk, the first snap, falling, and the zombies' win).
- **Differs from the original:** on the plants' side the spotlight turns round with the body, so the dancer stands in the middle of it; the original draws it unturned.
- Mowed or falling during its moonwalk, a dancer is drawn the way its side faces.

**Into the house.**

- **Differs from the original:** a dancer that reaches the house walks in on its walk, whatever phase it was in (`Dancer.intoHouse`). One called up past the edge may reach it standing with its arm up, where the original's would stand at the door. Its body changes to the walk at once, as every winner's does, a Pole Vaulting Zombie that arrives holding its pole too (`Zombie::WalkIntoHouse`'s `StartWalkAnim(0)`); the original's dancer keeps its clip.
- A blend a winner was in when the zombies won (one that had just stopped eating) goes on by the game over's ticks while the lawn stands still (`ZombieView.syncGameOverWalk`, `ReanimPlayer.advanceBlend`). A Pole Vaulting Zombie's landing changes at once too.

**Drops.** A dancer's head falls just under it (`drops.head.behind`), as its own image, and what falls off it is at its size. The Backup Dancer's head falls at the size it was on its body, where the original's `Zombie::DropHead` puts its effect at 1.05 instead of the zombie's 0.8 (in 1073 and 1096), so that it falls a little larger than the body's head, of the same picture (see the README's [Bug Fixes](../README.md#bug-fixes)).

**Pictures in packets and the almanac.**

- The dancers' Reanims are made at 24 fps (their Reanims' own `fps`).
- Their cached picture, used for a packet and the almanac's small window, is the Reanim's first frame (`ReanimatorCache::MakeCachedZombieFrame` asks for `anim_idle`, which their Reanim lacks): a moonwalk frame for the Dancing Zombie and a walk frame for the Backup Dancer (`packet.clip`, `portrait.clip`).
- In a packet and in hand they are drawn at the Reanim's own size, since the cache draws no zombie and so no `mScaleZombie` (`ZombieDraw.ownSize`); in the almanac's window, at the zombie's.
- The original's Dancing Zombie packet is its 0.375 at (−19, −40) combined with `Plant::DrawSeedType`'s 0.8 and (20, 42). With that 0.8 in the base's art, the packet is 0.375 at (−4.25, −10), and in hand it is (6, 10) further off (the presentation's `held`), drawn as the original draws it. The original has no Backup Dancer seed: its packet and the zombie in hand are drawn as the other zombies' are, its packet at 0.35 at (−5, −8), its feet and middle where theirs are.
- **Differs from the original:** in their small almanac windows the dancers are drawn at their lawn size, where the original draws its cached frame of them unscaled, a quarter larger, the Dancing Zombie 15 px and the Backup Dancer 20 px lower and 4 px left. They stand where v0.1.1's cached pictures put them (0.8 about the cache's middle, 16 px lower in it, the Backup Dancer a further (−8, 5)), a place with no counterpart in the original: `portrait` (24, 14.9) and (16, 19.9).

### Snorkel Zombie

The Snorkel Zombie (`pvz:snorkel`) is of the `snorkel` kind (`Snorkel`, `server/zombies/Snorkel.ts`; `Zombie::UpdateZombieSnorkel`).

- Introduced in 3-3, on waves 11 and 20; costs 3 points at weight 2000 from wave 10; 270 health; reaches the house at x = −130. Waves send it down pool rows alone (see [Waves](#waves)).
- On land it walks at 0.66–0.68. Going left, it jumps into the water once x is at most 720 (`anim_jumpinpool` at 16 fps, 119 ticks), going 0.2 px a tick. In its jump it is in the air (`airborne`): only a burning blast reaches it, it is not frozen (an Ice-shroom still chills it), and it drops no arm. At 0.83 of the jump it splashes (`pvz:splash` at 1.2 by 0.8, 47 px left of it; `pvz:plantingpool` 10 px left of it; `zombie_entering_water`). Its body goes up to 10 px higher over the jump, and the water's line cuts it from 0.8 of the way.
- Under the water it swims 0.3 px a tick on `anim_swim` at 12 fps, 0.12 chilled (`CHILLED_SPEED_FACTOR`), 10 px higher than it stands. Only what reaches under water hits it there (`Zombie::EffectedByDamage`'s `submerged`): burning blasts (the Jalapeno's fire among them), the Potato Mine, the Squash, the Tangle Kelp, lawn mowers and lobbed projectiles (`pvz:cabbage` and `pvz:melon`, whose plants are not in yet). Anything else passes it, and no other plant aims at it.
  - A lobbed projectile hits it only once it has come down more than 45 px from where it was thrown (`Projectile::FindCollisionTarget`), and is aimed 40 px short of it (`Plant::Fire`). Its splash reaches it at any height (`Projectile::IsZombieHitBySplash`). Its splat on it lies 60 px lower (`Projectile::DoImpact`, the presentation's `swimSplatDrop`).
  - **Not in the original**, whose projectiles that reach under water are all lobbed: one that flies level and reaches there (a Mod's) hits it as it meets it.
- Reaching a plant, it comes up to eat (`anim_uptoeat` at 24 fps, 50 ticks). It bites from the first tick, but chews only once it is up, on `anim_eat` at 20 fps. Coming up and eating, anything hits it. Its plant gone, it goes back down on the same clip backwards (50 ticks; `madeClips`' `reverse` in `tools/pvz/anim-defs.json`) without moving, out of reach again, then picks its speed again and swims on. A plant it meets as it goes down brings it up again once it is down.
- At x at most 25 it leaps out of the water: 15 px on, from 90 px down, coming up 2 px a tick, with a splash (`plant_water`), and walks on, its walk taken at once, not blended into (`StartWalkAnim(0)`). Going right (mind-controlled) it leaps out at x above 640 instead. Until it is all the way up, still only what reaches under water hits it (`mInPool`).
- Killed on land or in its jump, it is gone at once, without a fall (`Zombie::PlayDeathAnim`'s `DieNoLoot`). Its head lost as it swims under the water, it is gone at once too (`Zombie::UpdateDamageStates`); its loot drops as its head goes. Killed up eating, it sinks on `anim_death` at 14 fps (its `waterDeath`). Its head lost as it goes back down, it takes 1800 damage once it swims again, and sinks so too.
- Going right on land, it does not jump in: it walks on over the water (`IsWalkingBackwards`).
- Its splashes under the water are 37 px further left and 8 px lower than another zombie's (`Zombie::PoolSplash`), its swim being drawn further ahead than its walk: in the original a Tangle Kelp's on it, here those of one put down in water or out of a grave in water too. Its splash leaping out is any zombie's. Its shadow is 35 px ahead (2 behind when it walks right) and 5 px lower (`Zombie::DrawShadow`).
- It drops its own head (`IMAGE_REANIM_ZOMBIE_SNORKLE_HEAD`). The water round it is its animation's own (`parts.pool.water`), drawn whole and untinted.
- On land it eats nothing: it walks on past plants (`Zombie::CheckIfPreyCaught`).
- **Not in the original**, which has water in its pool rows alone: over any water it jumps in 41 px before another zombie would go in, and leaps out 31 px before another would come out (39 px after, going right). On the pool these are the original's 720, 25 and 641.
- **Not in the original**, which has no zombie seeds in water: one put down over water (a zombie seed, `/zombie` with a column) swims under it at once, with the splash of any zombie put down there (`plant_water`), 37 px further left and 8 px lower as its splashes under the water are. Its hidden zombie seed costs 75 and goes into water cells alone (see [Zombie and grid item seeds](#zombie-and-grid-item-seeds)).
- A Wall-nut's crumbs as it eats are 7 px further left and 70 px lower than any zombie's (`Zombie::AnimateChewEffect`, its `chewOffset`).

### Zomboni

The Zomboni (`pvz:zomboni`) is of the `zomboni` kind (`Zomboni`, `server/zombies/Zomboni.ts`; `Zombie::UpdateZamboni`). Its values are its definition's `zomboni`.

- Introduced in 3-6, on waves 11 and 20; costs 7 points at weight 2000 from wave 10; 1350 health; comes on at x 800–809 and reaches the house at x = −175. Waves send it down no pool row. It has no shadow, and is heard as it comes on (`zamboni`).
- It drives at a speed that goes by where it is: 0.25 px a tick at x 700 and beyond, down to 0.05 at 300, set each tick only while x is above 400, so from there on it keeps about 0.10. One put down nearer the house keeps the speed it came on with (0.23–0.37, `PickRandomSpeed`). Nothing chills or freezes it (`unchillable`), and it is fireproof.
- It bites no plant. Each tick it crushes the cell of the first plant its attack rect (10, −13, 133, 140) is over by 20 (`Zombie::CheckSquish`), every plant of that cell at once (`SquishAllInSquare`), as a Squash crushes those under it (`squishPlant`). It does not drive over a Spikeweed, a Squash or an awake plant with a fuse (the Cherry Bomb, the Jalapeno, an Ice-shroom or a Doom-shroom awake), and leaves a Spikeweed that shares a crushed cell (`Plant.drivenOver`; `Plant.spiky`, `Plant::IsSpiky`). A risen Potato Mine it crushes goes off under it.
- A plant crushed on land lies there flat for 500 ticks, a quarter as tall, and keeps no plant off its cell (`Plant::Squish`; `BoardSquished`, which a save keeps). So does one a Squash crushes.
- No part of it drops (`Zombie::CanLoseBodyParts`). A hit that reaches its body is heard on its metal (`shieldhit`); below two thirds of its health and below a third its body shows it, and below a third it smokes. Below 200 health it runs down of itself, 3 a tick, one tick in five. With none left it blows up and is gone at once, with its loot (`Zombie::ZamboniDeath`; `explosion`). A lawn mower blows it up too. A burning blast that takes all its health leaves its own charred remains. A Chomper swallows it whole.
- A Spikeweed's spikes pop its tires, and are spent on it: the Spikeweed is gone. It stops where it is and takes no more hits, and blows up 280 ticks on. Nearer the house than x 600 it rears up its other way once in four (`anim_wheelie2`), and blows up as that has it.
- Below 200 health it is drawn up to 1 px off each way, anew each tick. With popped tires it shakes over the last 0.3 of its clip, by more and more up to 1 px, and on until it blows up (`Zombie::UpdateReanim`; `ZomboniView.shake`).
- **The ice.** It leaves its row iced behind it (`Board::mIceMinX`, `mIceTimer`; `LevelState.iceTrails`): the ice ends 118 px right of its corner, never left of x 25, and runs from there to the board's right side. Each tick it lays ice, the ice has 3000 ticks again (`zomboni.ice: { behind, leastX, ticks }`); it fades over its last 10. Sparkles lie over it from its end, their alpha a tenth of the ticks it has left, at most 255, so that they fade from 2550 ticks before it is gone (`Board::UpdateIce`). A cell has ice from the column of its end + 12 on (`Board::IsIceAt`), and takes no plant then, with no advice given (`PLANTING_NOT_HERE`); a Grave Buster on a grave and a zombie seed go there all the same. A plant that stands on ice is left as it is.
- **Not in the original**, which has the zombies' Zomboni alone: one of the plants' side is its mirror image. It is drawn turned round across its width (`turnedOffsetX`), drives right, crushes the zombies' side's plants and leaves its own side's ice, which runs from the board's left side. A row has a trail of each side. Ice keeps only the other side's plants off, and only a Jalapeno of the other side melts it.
- **Not in the original**, whose Zomboni meets no zombie of another side: it runs a hostile zombie down as a zombie bites another (`Zombie::EatZombie`): on every 4th tick of its age 5 damage (its `bite`, 1.25 times a zombie's), through a shield and with no flash, to every one that `FindZombieTarget` would take, all at once (`zombieTargets`). It does not stop, but goes at 0.5 of its speed from the tick it first bites one to the first bite tick that finds none, slowing and speeding up at once; a save keeps it (`zomboni.runDown.speedScale`, `Zomboni.runningDown`). It is heard chewing as a zombie chews another as it first bites one, then at its first bite 150 ticks on, so every 152 ticks while it has any; with none, the next it meets is heard as it first bites it (`zomboni.runDown.chewTicks`, `Zomboni.chewCountdown`, `zombieChewedZombie`). There is no gulp as one is gone. Two hostile Zombonis run each other down, both slowed.
- **Not in the original**, whose Zomboni never goes into water: it goes into water and comes out of it about its middle, by two points of its own in place of x + 45 and x + 75 (`poolProbe`). It is in water while the pixels 1 and 140 right of where it stands are both over water, so that it goes in at x 619 and comes out at x 38; one of the plants' side has them mirrored, and goes in at x 61 and comes out at x 642. Its splash is 20 px nearer its back than a zombie's, about the vehicle's middle at the water's line, and 2.5 times as wide, as tall (`water.splashWidth`). In water it sinks as any zombie, with the plain swimmer's foam round its middle 3.5 times as wide, as tall, a little wider than the vehicle at the water's line (`water.foamX`, `foamWidth`), crushes what is in water, which goes as a plant a Tangle Kelp drags under does, with a splash about its middle (`plant_water`), and is not left flat, and lays no ice; a cell of water never has ice. Its seed and `/zombie` put it down there by the same two points: one put down in the last column of a pool row (the plants' side's in the first) is not in at once, and goes in as it drives on.
- In the almanac it stands on ice, its small window 3 px lower and its large one 30 px left and 5 px lower (`AlmanacDialog::DrawZombies`). On the street before a level it stands 30 px left and 10 px higher, and only in the last column, one of it placed before the others whatever its share (`CutScene::PlaceAZombie`, `CanZombieGoInGridSpot`, `PlaceStreetZombies`; `previewOffset`, `previewBlockedCells`, `streetFirst`).
- No level of the original gives its seed, whose cached picture (`ReanimatorCache::MakeCachedZombieFrame`) cuts off the vehicle's front. Its packet and the zombie in hand show it whole: the packet at 0.23 at (14, 3), 2 px right of the original's so that its front stays inside the frame, and in hand (68, −23) further off (`held`), its body's offset on the board (`Zombie::GetDrawPos`), so that the pointer is on the vehicle and not on the driver's legs.

### Bobsled Team

The Zombie Bobsled Team (`pvz:bobsled`) is of the `bobsled` kind (`Bobsled`, `server/zombies/Bobsled.ts`; `Zombie::UpdateZombieBobsled`). Its values are its definition's `bobsled`.

- Comes on from 3-6; costs 3 points at weight 2000 from wave 10. Each of the four has 270 health; the leader wears the sled as its helm, of 300. It comes on at x 880 and reaches the house at x = −100. Waves send it only down a row with the zombies' ice (`mIceTimer`), and only while some row's ice of theirs reaches nearer the house than x 700 (`Board::CanAddBobSled`, `bobsled.ice.waveX`); otherwise four plain Zombies come in its place (`Board::SpawnZombieWave`, `withoutIce`). The wave counts the leader alone, with its sled (`Board::TotalZombiesHealthInWave` leaves out those with a leader). None of it stands in the street before a level (`offStreet`).
- **The team.** The leader brings three riders on behind it, 50 px apart (`Board::AddZombieInRow`; its `followers`, each with it as its `leader`). All four push the sled at 0.6 px a tick on `anim_push` for 500 ticks, then jump on (`anim_jump`, held) and ride it at 0.6, whatever their clip. Pushing, each sits at its own height: the leader 10 px lower, the second and the fourth 9 px higher, the third 7 px lower (`mAltitude`); over the jump each goes up from its own start to 18 px, by fiftieths of the jump (`places`, `rideAltitude`). Their rects go up and down with them.
- With its sled the team keeps its row's ice at 500 ticks at least (`mIceTimer`). Past the ice's end by more than 10 px the leader takes 6 a tick without a flash, wearing its sled down (`bobsled.ice`).
- **Hits.** Weapons reach only the leader, its body the sled's (−50, 0, 275, 115) until it crashes, never the riders (`Zombie::EffectedByDamage`); once it has crashed, a hostile zombie's bite and a hostile Zomboni reach those too (`Zombie::FindZombieTarget`). A hit goes to the sled first, and what the sled does not take to the leader's body. None of the team loses a part (`Zombie::CanLoseBodyParts`), is chilled or frozen (`Zombie::CanBeChilled`), or bites anything: it rides on over plants (`Zombie::CheckIfPreyCaught`). A Squash passes it over (`Plant::FindSquashTarget`), and a lawn mower takes it in a puff (`Zombie::MowDown`).
  - **Differs from the original**, whose `Zombie::FindZombieTarget` takes the first zombie it overlaps in the list's order, a rider too: while the sled is whole, a hostile zombie's bite and a hostile Zomboni reach the leader alone, on its sled (`Zombie.keptFromZombies`).
- **The crash.** Its sled broken, by the ice or by a hit, the team comes down off it and walks off the wreck for 150 ticks (`Zombie::BobsledCrash`, `PHASE_BOBSLED_CRASHING`): the leader at a speed picked anew, its riders at the same, each from a point of its own walk, all at the rate of the leader's last clip. Ground weapons reach none of it then; a burning blast, a lawn mower and a Giant Wall-nut still reach the leader. Then the leader lets the team go: each goes its own way as a plain zombie, at a speed picked anew.
- **Burning.** A burning blast on the leader burns each of the team as it stands (`Zombie::BobsledBurn`, `ApplyBurn`): one in water is gone at once with its loot, alone; the rest burn where they stand, each dropping its loot.
- **Mowed.** A lawn mower or a pool cleaner takes the whole team: the one it meets with its loot, the rest without (`Zombie::MowDown`, `LawnMower::MowZombie`, `BobsledDie`; `Zombie.mowedWith`). If they were the level's last, the award drops from the last of them to go (`Zombie::TrySpawnLevelAward`).
- **As one while the sled is whole.** While the sled is whole, its leader gone however else (a Chomper swallows it, a Potato Mine takes it, the sled's 300 taken without a crash) takes the rest with it, without loot (`Zombie::DieNoLoot`, `BobsledDie`; `Bobsled.companions`). If they were the level's last, the award drops from the last of them to go (`Zombie::TrySpawnLevelAward`).
- **Not in the original**, whose team goes as one until it is let go (`Zombie::BobsledDie`): once it has crashed, any other death is one's own. One that starts to fall or is gone leaves its team: it falls as any zombie, dropping its own loot, and a leader gone so lets its riders go at once, as at its crash's end. The level's award drops as any zombie's, from the last to go.
- **The sled.** It is drawn among the team, by one of it or another (`Zombie::DrawBobsledReanim`; `BobsledView`), 76 px left of and 15 px below where the leader stands (`sled.x`, `y`). Pushing (and burned), and over the first half of the jump, the second rider draws its inside and its front under itself; once on, the leader draws the front over itself, and the last rider the inside under itself. The front shows the sled's damage below two thirds and a third of its health (`IMAGE_ZOMBIE_BOBSLED1` to `3`). It flashes as the leader is hit, and is black once burned.
- **The wreck.** It falls behind the leader by half the team's speed a tick and slides on 50 px easing out, comes down from 5 to 10 px over the first 75 ticks, and fades out over the last 30 (`IMAGE_ZOMBIE_BOBSLED4`, with no inside).
  - **Differs from the original**, whose leader draws it, so that it is gone as the team burns and the black sled is drawn whole again: it is a particle of its own (`bobsledCrashed`; `sled.wreck`, `pvz:bobsledwreck`), which goes on whatever becomes of the team. It is drawn at the leader's order, over the team and under the row's other zombies, goes at a speed of its own out of a crashing team's (0.23 to 0.37 a tick), and is not cut off at the water's line.
- **The team's order.** It is drawn under the row's other zombies: the last rider lowest, then the first and the second, the leader over them (`sled.renderOffsets`; `ZombieInitialize`'s 0, 1, 2 and 3 against a zombie's 4). Each keeps its order once the team breaks up.
- With its team no body flashes, and each one's shadow goes up and down with it, hidden while it jumps on and rides (`Zombie::HasShadow`). Off the team it drops its own head and hand.
- **Not in the original**, which sends a team only down the zombies' ice: one of the plants' side is its mirror image, on its side's ice, its riders behind it on the left.
- **Not in the original**, which has no seed for it: its hidden zombie seed costs 100 and goes onto its side's own ice alone (`placement: "ice"`; see [Zombie and grid item seeds](#zombie-and-grid-item-seeds)). Put down, the team rides its sled from the start, on the end of its jump (`Zombie.putDown`), as the original's street shows one on Bobsled Bonanza (`ZOMBIE_WAVE_CUTSCENE`).
- **Not in the original**, whose bobsleds never meet water: with its sled the team goes into water and out of it as one, by two points of the sled, −48 and 230 px right of where the leader stands (`sled.poolProbe`).
  - The riders sit as deep as the leader, each as much higher as it rides on the ground, its rects with it. The water's line cuts the sled off.
  - The splash is 36 px nearer the sled's back (`sled.splashBack`) and 4.5 times as wide as a plain one. The sled has foam of its own under its middle, 6.3 times as wide as a swimmer's, and none of the team has any (`sled.water`).
  - Put down over water, the whole team is in it from the start. Once crashed, each goes on in the water as any zombie.
- In the almanac it stands on ice. The original gives no seed for it: its packet, the team in hand and over a cell show all four riding the sled, at the end of its jump (`packet.time`), the packet at 0.15 at (8, 14).

### Dolphin Rider Zombie

The Dolphin Rider Zombie (`pvz:dolphin_rider`) is of the `dolphin` kind (`DolphinRider`, `server/zombies/DolphinRider.ts`; `Zombie::UpdateZombieDolphinRider`). Its values are its definition's `dolphin`.

- Introduced in 3-8, on waves 11 and 20; costs 3 points at weight 1500 from wave 10; 500 health; reaches the house at x = −100. Waves send it down pool rows alone (see [Waves](#waves)). It is heard as it comes on (`dolphin_appears`).
- **With its dolphin** it walks at 0.89–0.91 (`dolphin.rideSpeedPerTick`) on `anim_walkdolphin`, about 0.43 px a tick, and eats nothing. Going left, it jumps into the water once x is at most 720 (`anim_jumpinpool` at 16 fps, 282 ticks), where it stands, in the air (`airborne`). At 0.56 of the jump it splashes (`pvz:splash` at 1.2 by 0.8, 83 px left of it; `pvz:plantingpool` 46 px left of it; `zombie_entering_water`). Its jump through, it is in the water 70 px further left.
- **Riding** (`anim_ride` at 12 fps) it goes at the speed it walked at, 0.4 of it chilled (`CHILLED_SPEED_FACTOR`), its attack rect (−29, 0, 70, 115) (`dolphin.rideAttack`). With its head, and no Tangle Kelp holding it, it jumps the first plant that rect reaches, found as a Pole Vaulting Zombie finds what it vaults (a lily pad alone too), with `dolphin_before_jumping` and `plant_water`. At x at most 10 it rides out of the water with its dolphin as any zombie comes out: with a splash (`plant_water`), up from 40 px down a pixel a tick, at a speed picked anew.
- **Its dolphin's jump** (`anim_dolphinjump` at 10 fps, 230 ticks) goes 0.5 px a tick, up to 10 px higher over its first 120 ticks (`mAltitude`), in the air: as in its jump in, only a burning blast or a lawn mower reaches it, and nothing freezes it (an Ice-shroom still chills it). At 0.49 of the jump it comes down into the water (`pvz:splash` 63 px left of it, `pvz:plantingpool` 26 px left of it, `zombie_entering_water`) and goes no further, 56.5 px in all. Its jump through, it swims on 94 px further left without its dolphin. At 0.3 of the jump a Tall-nut its attack rect (−40, 0, 100, 115) reaches stops it (`zombieVaultBlocked`: `bonk` and `pvz:tallnutblock`): 25 px right of the Tall-nut's corner and 30 px up, it comes down a pixel a tick as it swims on, biting nothing meanwhile.
- **Swimming without its dolphin** (`anim_swim`) it goes at 0.23–0.37, as any zombie walks, its attack rect (30, 0, 30, 115) and its body (20, 0, 42, 115) (`dolphin.swimAttack`, `swimBody`), and eats only now (`anim_eat` at 36 fps). At x at most 10, going right (mind-controlled) past 680, it comes out of the water with a splash (`plant_water`), up from 40 px down, and walks on at 0.89–0.91 on `anim_walk`, eating nothing.
- Chill slows neither jump nor its animation: on a clip whose ground stands still `Zombie::UpdateAnimSpeed` sets no rate (`Zombie.chillSlows`; derived from the code, not seen in the game).
- **Drawing.** Riding, its body is drawn 70 px further right, in its dolphin's jump as much more as it is up, and swimming 50 px lower (`Zombie::GetDrawPos`; `DolphinRiderView.bodyShift`); its rects stay where they are. The water cuts it as the original's does, and its rects lose as much (`dolphinSink`): jumping in it is whole but from 0.56 to 0.65 of the way, cut 10 px below from 0.75; riding, cut 10 px below (15 dragged under); in its dolphin's jump 10 px below as it leaves the water and 13 px above from half way to 0.76; swimming whole but dying (44 px) or dragged under (36 px); coming out, as much as it is down. Its whitewater and its dolphin in the water are its animation's own (`parts.pool.water`), drawn whole and untinted. It has no shadow jumping in or in water; on land its shadow is 19 px ahead (15 walking right) and 11 px lower (`Zombie::DrawShadow`).
- **What reaches it.** A Squash passes it over jumping in, riding and in its dolphin's jump, and takes it swimming from 60 px behind its attack rect too (`squash.behind`, `Zombie.squashBehind`). A thrower aims 60 px further short of it riding (`Plant::Fire`, `Zombie.lobShort`). A splat on it swimming lies 60 px lower (`swimSplatDrop`). A Tangle Kelp holds it riding, swimming and coming out; riding, its vines are 20 px left of and 37 px below where it stands (`grabbed`). While one holds it, it does nothing of its own.
- **Burning and dying.** A burning blast takes it in the water or in either jump, with its loot and no charred remains (`Zombie::ApplyBurn`). Killed but swimming, it is gone at once (`Zombie::PlayDeathAnim`); swimming it sinks on `anim_death` at 24–30 fps, its fall not heard. With its dolphin it drops no arm; it drops its own head (`IMAGE_ZOMBIEDOLPHINRIDERHEAD`). A lawn mower takes it in a puff wherever it is (`Zombie::MowDown`).
- On land it eats nothing, with its dolphin or without it (`Zombie::CheckIfPreyCaught`).
- **Not in the original**, which has water in its pool rows alone: over any water it jumps in 41 px before another zombie would go in, and rides or swims out 16 px before another would come out (1 px after, going right). On the pool these are the original's 720, 10 and 680.
- **Not in the original**: one of the plants' side is its mirror image. It jumps in, rides right, jumps the zombies' side's plants and rides out at the mirrored places; swimming right it comes out past x 680, as the original's mind-controlled one does.
- **Not in the original**, whose rider never meets water again: out of the water with its dolphin, it jumps in again at water ahead of it by the same test. Without its dolphin, where it would no longer come out, it goes back in the way it came out, the other way round: with the splash of any zombie going in, 40 px down a pixel a tick, the water hiding as much, then swimming on at 0.23–0.37, eating.
- **Not in the original**, which has no zombie seeds in water: its hidden zombie seed costs 75 and goes into water cells alone (see [Zombie and grid item seeds](#zombie-and-grid-item-seeds)). Put down over water, it rides its dolphin at once, with the splash of any zombie put down there (`plant_water`).
- In the almanac it is in place 14, from 3-8, on the day's ground, its small window 2 px left and 10 px higher (`AlmanacDialog::DrawZombies`). The original gives no seed for it: its packet shows its `anim_idle` at 0.35 at (−5.5, −12.3), the whole picture, its dolphin included, centered where the plain zombie's is in its packet.

## Coins

Coins follow `Board::DropLootPiece`.

- **Roll.** Each zombie rolls 0–29999 once, when it loses its head or is mowed, burned or instantly killed. The chances scale with its value (`zombieValue`: its `zombiePool` points, otherwise the zombie's own `wave.points`, so a zombie the level does not pick drops by its value too; every zombie has a `wave`). For a zombie of value *v*:

| Roll below | Drop | Worth | Plain Zombie's chance |
| --- | --- | --- | --- |
| 14 × *v* | Diamond (gold coin until the first seed-slot upgrade) | 100 coins, shown as $1000 | about 0.05 % |
| 250 × *v* | Gold coin | 5 coins, shown as $50 | about 0.8 % |
| 2500 × *v* | Silver coin | 1 coin, shown as $10 | 7.5 % |

- **When coins drop.** Nothing drops once the award has. During the first adventure, coins drop from level 11 (2-1) on; after the adventure is finished, on every level (`Board::CanDropLoot`). A level outside the Adventure, such as a test level, drops them on a first adventure too. Wall-nut Bowling drops none. No level setting is involved.
- **2-1's first-adventure rules.** Its script adds `loot.firstCoinAfterWave`, which guarantees a first coin with a pickup arrow after wave 5, and `loot.savingsCap` (75 coins, the first slot's price), which stops any drop that would bring the coins, counting the ones in flight and a gold coin for each lawn mower still on the lawn, to the upgrade price.
- **Presents.** A script's `loot.present` drops an item of the `unlock` kind in place of the loot: 3-2's mini-games present (see [3-2](#3-2)). It drops only while its mode is not the player's (the start's `unlockedModes`, from the profile).
- **Collecting.** Coins are `kind: "money"` items that spin once landed and fly to the bottom-left coin bank. The bank shows for 1000 ticks and fades over its last 15; it also shows when the game is paused (not by the debug console's pause) and stands beside Crazy Dave while he is out. It keeps its margin from the UI area's left edge, and coins fly to it there (`LevelStage.coinBankOffset`); beside Dave it stays at its place in the 800 layout he stands in.
- **Lawn mowers.** From 200 ticks after the award, each unused lawn mower turns into a gold coin every 40 ticks, from the bottom row up, with a rising note.
- **The purse.** The profile owns it: starting and restoring a level take the coins and seed-slot upgrades from it, and every change in the level (including `/money`) is written back at once.
- The `items` presentation table supplies the items' visuals, animations and sounds.

## Almanac

- **Shared look.** Installed plants and zombies share their almanac animation, body coordinates, scale and shadow with the level presentation definitions. The chooser's preview zombies also use their idle clip's coordinates directly.
- **Plant page.** It is the chooser's grid (`AlmanacDialog::GetSeedPosition`): a plant's place is its seed's `position`, its name its presentation's `visual.nameKey`. A plant's cost and recharge are its seed definition's `sunCost` and `cooldownTicks`, as the original's almanac reads `gPlantDefs`.
- **Zombie page.** Its windows are the gameplay `almanac` table, by zombie ID: `{place, startingLevel, spawnedOnly?, afterAdventure?}`; a zombie's name is its presentation's `nameKey`.
  - The Ducky Tube Zombie (`pvz:ducky_tube`, place 10, from 3-1) is a zombie for the almanac and the street's preview alone, as the original's `ZOMBIE_DUCKY_TUBE` is: the plain Zombie, which no wave picks and no seed puts down, its pictures the plain Zombie's with the tube in every clip (no `parts.pool` to hide it). The street of a board with water shows one as a level opens. On the lawn a zombie wears a tube or not (see [Zombies in water](#zombies-in-water)). `/zombie ducky_tube` still puts this one down: it has its tube on land too, cut off at the water's line as its body is, with the foam of a zombie without one.
- **Grounds.** The presentation's `almanac` table gives the ground each plant or zombie stands on (`ground`: `day`, `night`, `pool`, `nightpool`, `roof` or `ice`; the day's without an entry). An upgrade plant's card has the upgrades' packet (its seed's `upgrade`).
- **Data.** Like the store's, the tables are read with the rest of the gameplay definitions, Mods' included, and the app builds the backend's catalogs from them; `server/menu/almanacCatalog` only applies the unlock rules.
- **What the player sees.** The almanac follows the current profile:
  - It lists only the installed plants whose seeds the player owns (the profile's `seeds` plus `seedBank.startingSeeds`, as for the chooser), and leaves the others undrawn.
  - A zombie shows from its `gZombieDefs` `mStartingLevel` (`ZombieIsShown`; the Backup Dancer, the Zombie Bobsled Team and the Imp only after that level); otherwise its window is blank and cannot be clicked. It is described only after that level (`ZombieHasDescription`); before then the description box centres `NOT_ENCOUNTERED_YET`.
  - A finished adventure shows every zombie.
  - With `/cheatseed` it shows and describes everything, and adds pages for the other seed groups: a card shows what its seed puts down where a plant stands, on the day ground (a plant on its own almanac ground), as the level draws it: a zombie 30 px left of and above the cell (10 px lower here), moved by its `almanacOffset` as in the zombie page's large window, standing on its idle or, where its packet gives a `time`, as the packet holds it (a Bobsled Team on its sled, with no shadow, as in the level); a grave or crater at its presentation `cell`.
- **Not yet implemented.** The original also describes a zombie defeated since the player was selected (`gZombieDefeated`), and draws the Zombie Yeti as a silhouette before it can spawn; here the Yeti stays hidden until then.

## Differences from the original

Each is described in its section above. The README's [Bug Fixes](../README.md#bug-fixes) lists the original's problems the project fixes.

- A zombie both mind-controlled and chilled is drawn in a tint between purple and blue.
- With no zombie to drop it, the level award comes down in the middle of the lawn.
- Whack a Zombie drops its award when its final group cannot rise and the lawn is empty, so the level always ends.
- The dance beat follows the level's ticks, not the app's updates, so pausing cannot steer it.
- A dancer that reaches the house switches to its walk; on the plants' side its spotlight turns round with it.
- The dancers' almanac windows are drawn at their lawn size.
- Once 1-4 has rolled its sod, the day's lawn is drawn whole as one picture.
- 3-5 is an ordinary pool level in place of the mini-game Big Trouble Little Zombie (a placeholder).
- The Sea-shroom's almanac entry has no moving water over its night pool ground.
