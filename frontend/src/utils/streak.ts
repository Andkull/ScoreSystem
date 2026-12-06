import type { PlayerData } from '../blockchain/contractFunctions';

// The win streak to show. The contract already reads a lapsed streak as 0,
// but the page's copy is only as fresh as the last read: once the deadline
// (the last second a new guess keeps the streak) has passed on the clock,
// the streak is gone whatever the copy says. 0 as a deadline: never played.
export function shownStreak(
  player: Pick<PlayerData, 'currentStreak' | 'streakDeadline'>,
  nowSeconds: number,
): bigint {
  const { currentStreak, streakDeadline } = player;
  if (streakDeadline !== 0n && BigInt(nowSeconds) > streakDeadline) return 0n;
  return currentStreak;
}
