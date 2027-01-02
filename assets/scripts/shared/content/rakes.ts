/**
 * Rakes (GridItem GRIDITEM_RAKE): the store's rake, which Board::PlaceRake lays on a lawn for a player who has one left,
 * or a rake seed puts down, which the original has none of. It lies in its cell, beside any plant or grave there,
 * until a zombie of the other side comes over it, then swings up and hits that zombie (GridItem::UpdateRake).
 */

/** A rake's type among the things of a cell (GridItemSnapshot). */
export const RAKE = 'pvz:rake'

/**
 * GRIDITEM_STATE_RAKE_ATTRACTING until it draws a zombie coming on into its row (Board::PickRowForNewZombie), then
 * _WAITING, and _TRIGGERED once a zombie sets it off (GridItem::UpdateRake).
 */
export const RAKE_STATES = ['attracting', 'waiting', 'triggered'] as const
export type RakeState = typeof RAKE_STATES[number]

/** Board::PlaceRake: a level's rake lies in the eighth column (mGridX 7)... */
export const RAKE_COLUMN = 7

/** Board::PlaceRake: ...of a land row of the first five (PLANTROW_NORMAL, rows 0 to 4): never the sixth. */
export const RAKE_LAST_ROW = 4

/**
 * GridItem::RakeFindZombie: a zombie sets it off as its body (Zombie::GetZombieRect) comes over the 63 pixels from its
 * cell's left, or touches them (Rect(mPosX, mPosY, 63, 80), GetRectOverlap >= 0).
 */
export const RAKE_REACH = 63

/** GridItem::UpdateRake: the blow (TakeDamage(1800, 0)). */
export const RAKE_DAMAGE = 1800

/**
 * Board::CreateRakeReanim holds REANIM_RAKE still (mAnimRate 0); set off it plays at 20 frames a second
 * (GridItem::UpdateRake), its Reanim's own pace, once, and holds its last frame.
 */
export const RAKE_FPS = 20

/**
 * GridItem::UpdateRake: the blow lands at ShouldTriggerTimedEvent(0.8) of the swing, which Reanimation::Update's steps
 * of 0.01f x 20 / 8 frames a tick, added up in floats, pass on the 33rd tick after it is set off (0.79999977 on the
 * 32nd).
 */
export const RAKE_HIT_TICK = 33

/** GridItem::UpdateRake: it goes 200 ticks after it is set off (mGridItemCounter, GridItemDie). */
export const RAKE_TICKS = 200
