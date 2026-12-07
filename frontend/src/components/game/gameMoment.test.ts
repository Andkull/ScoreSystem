import { describe, expect, it } from 'vitest';
import { gameMoment, type MomentInputs } from './gameMoment';

// A registered player with nothing in flight and no cooldown.
const READY: MomentInputs = {
  result: undefined,
  commitPending: false,
  revealPending: false,
  revealable: false,
  committed: false,
  expired: false,
  revealSettling: false,
  onCooldown: false,
};

describe('gameMoment', () => {
  it('is pick when a number can be chosen', () => {
    expect(gameMoment(READY)).toBe('pick');
  });

  it('tells the two sends apart: locking in, then revealing', () => {
    expect(gameMoment({ ...READY, commitPending: true })).toBe('locking');
    expect(
      gameMoment({ ...READY, committed: true, revealPending: true, revealSettling: true }),
    ).toBe('revealing');
  });

  it('is locked while a guess waits to be revealed from this browser', () => {
    expect(gameMoment({ ...READY, committed: true, revealable: true })).toBe('locked');
  });

  it('is won or lost once the result is read, whatever else is true', () => {
    const settled = { ...READY, committed: true, revealSettling: true, onCooldown: true };
    expect(gameMoment({ ...settled, result: { won: true } })).toBe('won');
    expect(gameMoment({ ...settled, result: { won: false } })).toBe('lost');
    // The result stays up while the cooldown it started already runs.
    expect(gameMoment({ ...READY, onCooldown: true, result: { won: true } })).toBe('won');
  });

  it('is late when the reveal window closed on a commit', () => {
    expect(gameMoment({ ...READY, committed: true, expired: true })).toBe('late');
    // Also during the cooldown the expired commit started.
    expect(gameMoment({ ...READY, committed: true, expired: true, onCooldown: true })).toBe('late');
  });

  it('is not late while a reveal for that commit is still settling', () => {
    expect(
      gameMoment({ ...READY, committed: true, expired: true, revealSettling: true }),
    ).toBe('pick');
  });

  it('is cooldown when only the clock is left', () => {
    expect(gameMoment({ ...READY, onCooldown: true })).toBe('cooldown');
  });

  it('puts a send ahead of a guess waiting and of the clock', () => {
    expect(
      gameMoment({ ...READY, commitPending: true, onCooldown: true }),
    ).toBe('locking');
    expect(
      gameMoment({ ...READY, committed: true, revealable: true, onCooldown: true }),
    ).toBe('locked');
  });

  it('falls back to pick or the clock for a commit that cannot be revealed here', () => {
    // Secret missing, window still open: a new guess may replace it.
    expect(gameMoment({ ...READY, committed: true })).toBe('pick');
    expect(gameMoment({ ...READY, committed: true, onCooldown: true })).toBe('cooldown');
  });
});
