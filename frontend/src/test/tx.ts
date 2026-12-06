import { act } from '@testing-library/react';
import { expect } from 'vitest';
import { UserRejectedRequestError, type Hash } from 'viem';
import type { OnSubmitted } from '../blockchain/contractFunctions';

export const TX_HASH: Hash = `0x${'ab'.repeat(32)}`;

// The shared lifecycle copy every card must show (see TxStatus).
export const AWAITING_WALLET = 'Confirm the transaction in your wallet...';
export const WAITING = 'Waiting for confirmation...';
export const REJECTED = 'Transaction rejected in wallet.';

export function userRejection() {
  return new UserRejectedRequestError(new Error('User denied'));
}

// A mocked contract write whose wallet send and receipt the test drives by
// hand. Install with `vi.mocked(fn).mockImplementation(write.impl)`. The
// write functions take `onSubmitted` as their last argument.
export function controlledWrite<T>() {
  let onSubmitted: OnSubmitted | undefined;
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {
    impl: (...args: unknown[]) => {
      onSubmitted = args.at(-1) as OnSubmitted;
      return promise;
    },
    // The wallet sent the transaction.
    submit(hash: Hash = TX_HASH) {
      if (!onSubmitted) throw new Error('write was not called');
      const report = onSubmitted;
      act(() => report(hash));
    },
    resolve,
    reject,
  };
}

// A send button while its write is in flight or unconfirmed: aria-disabled,
// not disabled, so it keeps keyboard focus (and its handler ignores clicks).
export function expectBusy(button: HTMLElement) {
  expect(button).toBeEnabled();
  expect(button).toHaveAttribute('aria-disabled', 'true');
}

// A send button that can send again.
export function expectSendable(button: HTMLElement) {
  expect(button).toBeEnabled();
  expect(button).not.toHaveAttribute('aria-disabled');
}

// After a write succeeds the card's send button goes away or is disabled:
// focus must land on the outcome (TxStatus), not drop to the page.
export function expectOutcomeFocused(outcome: HTMLElement) {
  expect(outcome.closest('.txStatus')).toHaveFocus();
}
