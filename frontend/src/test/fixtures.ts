import { zeroHash } from 'viem';
import type { PlayerData } from '../blockchain/contractFunctions';

// One place to build a player as the contract returns it, so a new
// PlayerView field (#2, #37) is added here once instead of in every test.
// Defaults: a registered player with no points who has never played.
export function playerData(overrides: Partial<PlayerData> = {}): PlayerData {
  return {
    score: 0n,
    registered: true,
    wonTshirt: false,
    lastPlayed: 0n,
    nextPlayAt: 0n,
    // No pending commit (#2) and no streak yet (#37).
    commitHash: zeroHash,
    commitBlock: 0n,
    revealDeadlineBlock: 0n,
    commitExpired: false,
    currentStreak: 0n,
    bestStreak: 0n,
    streakDeadline: 0n,
    ...overrides,
  };
}
