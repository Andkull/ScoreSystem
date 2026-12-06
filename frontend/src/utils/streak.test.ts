import { describe, expect, it } from 'vitest';
import { shownStreak } from './streak';

const NOW = 1_800_000_000;

describe('shownStreak', () => {
  it('shows the streak up to and including its deadline', () => {
    expect(shownStreak({ currentStreak: 3n, streakDeadline: BigInt(NOW) }, NOW)).toBe(3n);
  });

  it('shows none once the deadline has passed on the clock', () => {
    expect(shownStreak({ currentStreak: 3n, streakDeadline: BigInt(NOW - 1) }, NOW)).toBe(0n);
  });

  it('has no deadline to pass before the first guess', () => {
    expect(shownStreak({ currentStreak: 0n, streakDeadline: 0n }, NOW)).toBe(0n);
  });
});
