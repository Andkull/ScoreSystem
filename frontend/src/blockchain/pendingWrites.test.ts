import { afterEach, describe, expect, it } from 'vitest';
import {
  dismissOutcome,
  finishWrite,
  getPendingWrite,
  pendingWritesForTests,
  setOutcome,
  startWrite,
  writeKey,
} from './pendingWrites';

const KEY = '0xabc:transfer';
const HASH = `0x${'ab'.repeat(32)}` as const;

afterEach(() => pendingWritesForTests.clear());

// Commit and reveal are separate writes: a reveal must not be blocked by, or
// overwrite, the commit's outcome (#18).
describe('writeKey', () => {
  it('keeps the commit and the reveal of one account apart', () => {
    const account = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
    expect(writeKey(account, 'commit')).toBe(`${account.toLowerCase()}:commit`);
    expect(writeKey(account, 'commit')).not.toBe(writeKey(account, 'reveal'));
  });
});

// Store-level rules the hook can't reach on its own (its lock blocks a
// second run while a refresh is in progress).
describe('pendingWrites: dismissal requested during a refresh', () => {
  it('applies to the outcome it was requested for', () => {
    startWrite(KEY, 'sending', { phase: 'wallet' });
    setOutcome(KEY, { phase: 'confirmed', hash: HASH, result: 'done' });
    dismissOutcome(KEY);
    expect(getPendingWrite(KEY)?.outcome?.phase).toBe('confirmed');

    finishWrite(KEY);
    expect(getPendingWrite(KEY)).toBeUndefined();
  });

  it('is cancelled by a newer outcome', () => {
    startWrite(KEY, 'sending', { phase: 'wallet' });
    setOutcome(KEY, { phase: 'confirmed', hash: HASH, result: 'done' });
    dismissOutcome(KEY);
    setOutcome(KEY, { phase: 'failed', hash: HASH, message: 'Reverted.' });

    finishWrite(KEY);
    expect(getPendingWrite(KEY)?.outcome).toEqual({
      phase: 'failed',
      hash: HASH,
      message: 'Reverted.',
    });
  });

  it('never clears an unconfirmed write', () => {
    startWrite(KEY, 'sending', { phase: 'wallet' });
    setOutcome(KEY, {
      phase: 'unconfirmed',
      hash: HASH,
      message: 'Not confirmed yet.',
      failedChecks: 0,
      also: [],
    });
    dismissOutcome(KEY);
    finishWrite(KEY);
    expect(getPendingWrite(KEY)?.outcome?.phase).toBe('unconfirmed');
  });
});
