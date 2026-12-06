import { act, renderHook, waitFor } from '@testing-library/react';
import {
  UserRejectedRequestError,
  type Hash,
  type TransactionReceipt,
} from 'viem';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { findTransactionReceipt } from '../blockchain/contractFunctions';
import { UserFacingError } from '../blockchain/errors';
import { getPendingWrite, pendingWritesForTests } from '../blockchain/pendingWrites';
import {
  ReceiptUnavailableError,
  ResultUnreadableError,
  TransactionReplacedError,
  TransactionRevertedError,
} from '../blockchain/txErrors';
import { useTransaction, type TxContext } from './useTransaction';

// A promise the test resolves by hand, to observe in-between states.
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const HASH: Hash = `0x${'ab'.repeat(32)}`;

vi.mock('../blockchain/contractFunctions', () => ({
  findTransactionReceipt: vi.fn(),
}));

function minedReceipt(status: 'success' | 'reverted') {
  return { status, logs: [], transactionHash: HASH } as unknown as TransactionReceipt;
}

// A hook whose last write was sent but whose receipt couldn't be fetched.
async function renderUnconfirmed(
  fromReceipt: (receipt: TransactionReceipt) => string = () => 'from receipt',
  key?: string,
) {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const onSettled = vi.fn(async () => {});
  const hook = renderHook(
    ({ writeKey }: { writeKey?: string }) => useTransaction<string>(writeKey),
    { initialProps: { writeKey: key } },
  );
  await act(async () => {
    await hook.result.current.run(
      async ({ onSubmitted }) => {
        onSubmitted(HASH);
        throw new ReceiptUnavailableError(HASH, new Error('timeout'));
      },
      onSettled,
      fromReceipt,
    );
  });
  onSettled.mockClear();
  return { ...hook, onSettled };
}

describe('useTransaction', () => {
  it('starts idle and not pending', () => {
    const { result } = renderHook(() => useTransaction<string>());
    expect(result.current.status).toEqual({ phase: 'idle' });
    expect(result.current.pending).toBe(false);
  });

  it('goes awaiting wallet → pending with the hash → confirmed with the result', async () => {
    const { result } = renderHook(() => useTransaction<string>());
    const action = deferred<string>();
    let ctx!: TxContext;

    let run!: Promise<string | undefined>;
    act(() => {
      run = result.current.run((tx) => {
        ctx = tx;
        return action.promise;
      });
    });
    expect(result.current.status).toEqual({ phase: 'wallet' });
    expect(result.current.pending).toBe(true);

    act(() => ctx.onSubmitted(HASH));
    expect(result.current.status).toEqual({ phase: 'pending', hash: HASH });
    expect(result.current.pending).toBe(true);

    let outcome: string | undefined;
    await act(async () => {
      action.resolve('receipt');
      outcome = await run;
    });
    expect(outcome).toBe('receipt');
    expect(result.current.status).toEqual({
      phase: 'confirmed',
      hash: HASH,
      result: 'receipt',
    });
    expect(result.current.pending).toBe(false);
  });

  it('shows the outcome at once but stays pending until the refresh has finished', async () => {
    const { result } = renderHook(() => useTransaction<string>());
    const refresh = deferred();
    const onSettled = vi.fn(() => refresh.promise);

    let run!: Promise<unknown>;
    act(() => {
      run = result.current.run(async () => 'done', onSettled);
    });

    // The action is done and the refresh has started but not finished.
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
    expect(result.current.status.phase).toBe('confirmed');
    expect(result.current.pending).toBe(true);

    await act(async () => {
      refresh.resolve();
      await run;
    });
    expect(result.current.pending).toBe(false);
  });

  it('marks a rejected wallet prompt as rejected and re-enables right away', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error');
    const { result } = renderHook(() => useTransaction<string>());
    const rejection = new UserRejectedRequestError(new Error('User denied'));
    const refresh = vi.fn(async () => {});

    let outcome: unknown = 'not set';
    await act(async () => {
      outcome = await result.current.run(async () => {
        throw rejection;
      }, refresh);
    });

    expect(outcome).toBeUndefined();
    expect(result.current.status).toEqual({
      phase: 'rejected',
      message: 'Transaction rejected in wallet.',
    });
    expect(result.current.pending).toBe(false);
    // Nothing was sent, so no refresh (it would keep the button busy).
    expect(refresh).not.toHaveBeenCalled();
    // User-caused, so a warning rather than an error.
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(rejection);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('marks a failure before the wallet prompt as failed, without a hash', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransaction<string>());
    const failure = new UserFacingError('Connect your wallet first');
    const refresh = vi.fn(async () => {});

    let outcome: unknown = 'not set';
    await act(async () => {
      outcome = await result.current.run(async () => {
        throw failure;
      }, refresh);
    });

    expect(outcome).toBeUndefined();
    expect(result.current.status).toEqual({
      phase: 'failed',
      message: 'Connect your wallet first',
    });
    expect(result.current.pending).toBe(false);
    expect(refresh).toHaveBeenCalledOnce();
    // The failure is logged, and nothing else (e.g. React warnings) is hidden.
    expect(console.error).toHaveBeenCalledExactlyOnceWith(failure);
  });

  it('keeps the hash when a sent transaction fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransaction<string>());
    const reverted = new UserFacingError('Transaction reverted');

    await act(async () => {
      await result.current.run(async ({ onSubmitted }) => {
        onSubmitted(HASH);
        throw reverted;
      });
    });

    expect(result.current.status).toEqual({
      phase: 'failed',
      hash: HASH,
      message: 'Transaction reverted',
    });
    expect(result.current.pending).toBe(false);
  });

  it('re-enables and still returns the receipt when the refresh fails after a success', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransaction<string>());
    const refreshError = new Error('RPC down');

    let outcome: unknown = 'not set';
    await act(async () => {
      outcome = await result.current.run(
        async () => 'receipt',
        async () => {
          throw refreshError;
        },
      );
    });

    expect(outcome).toBe('receipt');
    expect(result.current.pending).toBe(false);
    expect(result.current.status).toEqual({
      phase: 'confirmed',
      result: 'receipt',
      refreshFailed: true,
    });
    // The refresh error is logged rather than lost.
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      'Refresh after transaction failed',
      refreshError,
    );
  });

  it('keeps the action failure when the refresh fails too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransaction<string>());
    const failure = new UserFacingError('first failure');
    const refreshError = new Error('RPC down');

    let outcome: unknown = 'not set';
    await act(async () => {
      outcome = await result.current.run(
        async () => {
          throw failure;
        },
        async () => {
          throw refreshError;
        },
      );
    });

    expect(outcome).toBeUndefined();
    expect(result.current.pending).toBe(false);
    expect(result.current.status).toEqual({
      phase: 'failed',
      message: 'first failure',
    });
    expect(console.error).toHaveBeenNthCalledWith(1, failure);
    expect(console.error).toHaveBeenNthCalledWith(
      2,
      'Refresh after transaction failed',
      refreshError,
    );
  });

  it('clears the previous outcome when a new run starts', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransaction<string>());

    const failure = new UserFacingError('first failure');
    await act(async () => {
      await result.current.run(async () => {
        throw failure;
      });
    });
    expect(result.current.status.phase).toBe('failed');

    const second = deferred<string>();
    let run!: Promise<unknown>;
    act(() => {
      run = result.current.run(() => second.promise);
    });
    expect(result.current.status).toEqual({ phase: 'wallet' });

    await act(async () => {
      second.resolve('ok');
      await run;
    });
    expect(result.current.status.phase).toBe('confirmed');
    expect(console.error).toHaveBeenCalledExactlyOnceWith(failure);
  });

  it("marks a sent transaction whose receipt couldn't be fetched as unconfirmed", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransaction<string>());
    const error = new ReceiptUnavailableError(HASH, new Error('timeout'));

    await act(async () => {
      await result.current.run(async ({ onSubmitted }) => {
        onSubmitted(HASH);
        throw error;
      });
    });

    expect(result.current.status).toEqual({
      phase: 'unconfirmed',
      hash: HASH,
      message: error.message,
    });
    expect(result.current.pending).toBe(false);
    expect(console.error).toHaveBeenCalledExactlyOnceWith(error);
  });

  it("marks a mined transaction whose result can't be read as unreadable, not failed", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransaction<string>());
    const error = new ResultUnreadableError(HASH, 'You played, but...');

    await act(async () => {
      await result.current.run(async () => {
        throw error;
      });
    });

    expect(result.current.status).toEqual({
      phase: 'unreadable',
      hash: HASH,
      message: 'You played, but...',
    });
    // Logged with the hash, so the transaction can be looked up.
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      'Transaction result unreadable',
      HASH,
      error,
    );
  });

  it('shows a refresh failure after an unreadable (mined) write', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransaction<string>());

    await act(async () => {
      await result.current.run(
        async () => {
          throw new ResultUnreadableError(HASH, 'You played, but...');
        },
        async () => {
          throw new Error('RPC down');
        },
      );
    });

    expect(result.current.status).toEqual({
      phase: 'unreadable',
      hash: HASH,
      message: 'You played, but...',
      refreshFailed: true,
    });
  });

  it('sends once when run() is called again while a run is in flight', async () => {
    const { result } = renderHook(() => useTransaction<string>());
    const action = deferred<string>();
    const first = vi.fn(() => action.promise);
    const second = vi.fn(async () => 'second');

    let run1!: Promise<string | undefined>;
    let run2!: Promise<string | undefined>;
    act(() => {
      run1 = result.current.run(first);
      run2 = result.current.run(second);
    });

    await expect(run2).resolves.toBeUndefined();
    expect(second).not.toHaveBeenCalled();
    expect(result.current.status).toEqual({ phase: 'wallet' });

    await act(async () => {
      action.resolve('first');
      await run1;
    });
    expect(first).toHaveBeenCalledOnce();
    expect(result.current.status).toMatchObject({
      phase: 'confirmed',
      result: 'first',
    });
  });

  it('ignores a hash reported after the run has settled', async () => {
    const { result } = renderHook(() => useTransaction<string>());
    let ctx!: TxContext;

    await act(async () => {
      await result.current.run(async (tx) => {
        ctx = tx;
        return 'receipt';
      });
    });
    act(() => ctx.onSubmitted(HASH));
    expect(result.current.status).toEqual({
      phase: 'confirmed',
      result: 'receipt',
    });

    // Nor can it overwrite a newer run.
    const next = deferred<string>();
    act(() => {
      void result.current.run(() => next.promise);
    });
    act(() => ctx.onSubmitted(HASH));
    expect(result.current.status).toEqual({ phase: 'wallet' });
  });

  it('reset() keeps a confirmed outcome while its refresh runs, so a refresh failure still shows', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransaction<string>());
    const refresh = deferred();
    const onSettled = vi.fn(() => refresh.promise);

    let run!: Promise<unknown>;
    act(() => {
      run = result.current.run(async () => 'done', onSettled);
    });
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
    expect(result.current.status.phase).toBe('confirmed');

    // E.g. the user edits the form while the page refreshes.
    act(() => result.current.reset());
    expect(result.current.status.phase).toBe('confirmed');
    // Buttons stay disabled until the refresh lands.
    expect(result.current.pending).toBe(true);

    await act(async () => {
      refresh.reject(new Error('RPC down'));
      await run;
    });
    expect(result.current.status).toEqual({
      phase: 'confirmed',
      result: 'done',
      refreshFailed: true,
    });
    expect(result.current.pending).toBe(false);

    // Once the refresh is done, reset() dismisses it.
    act(() => result.current.reset());
    expect(result.current.status).toEqual({ phase: 'idle' });
  });

  it('reset() during the refresh dismisses the outcome once the refresh lands', async () => {
    const { result } = renderHook(() => useTransaction<string>());
    const refresh = deferred();

    let run!: Promise<unknown>;
    act(() => {
      run = result.current.run(async () => 'done', () => refresh.promise);
    });
    await waitFor(() => expect(result.current.status.phase).toBe('confirmed'));

    act(() => result.current.reset());
    expect(result.current.status.phase).toBe('confirmed');

    await act(async () => {
      refresh.resolve();
      await run;
    });
    expect(result.current.status).toEqual({ phase: 'idle' });
    expect(result.current.pending).toBe(false);
  });

  it('reset() during the refresh after a pre-send failure dismisses it once the refresh lands', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransaction<string>());
    const refresh = deferred();

    let run!: Promise<unknown>;
    act(() => {
      run = result.current.run(async () => {
        throw new UserFacingError('Not enough points');
      }, () => refresh.promise);
    });
    await waitFor(() => expect(result.current.status.phase).toBe('failed'));

    act(() => result.current.reset());
    await act(async () => {
      refresh.resolve();
      await run;
    });
    expect(result.current.status).toEqual({ phase: 'idle' });
  });

  it('a new outcome cancels a dismissal requested for the previous one', async () => {
    const { result } = renderHook(() => useTransaction<string>());
    const refresh = deferred();
    let run!: Promise<unknown>;
    act(() => {
      run = result.current.run(async () => 'first', () => refresh.promise);
    });
    await waitFor(() => expect(result.current.status.phase).toBe('confirmed'));
    act(() => result.current.reset());
    await act(async () => {
      refresh.resolve();
      await run;
    });

    await act(async () => {
      await result.current.run(async () => 'second', async () => {});
    });
    expect(result.current.status).toEqual({ phase: 'confirmed', result: 'second' });
  });

  it('reset() never clears a sent transaction that is still pending', () => {
    const { result } = renderHook(() => useTransaction<string>());
    const action = deferred<string>();
    let ctx!: TxContext;
    act(() => {
      void result.current.run((tx) => {
        ctx = tx;
        return action.promise;
      });
    });
    act(() => ctx.onSubmitted(HASH));

    act(() => result.current.reset());
    expect(result.current.status).toEqual({ phase: 'pending', hash: HASH });
  });

  it('reset() dismisses a finished outcome', async () => {
    const { result } = renderHook(() => useTransaction<string>());
    await act(async () => {
      await result.current.run(async () => 'ok');
    });
    expect(result.current.status.phase).toBe('confirmed');

    act(() => result.current.reset());
    expect(result.current.status).toEqual({ phase: 'idle' });
  });

  it('reset() does nothing while a transaction is in flight', () => {
    const { result } = renderHook(() => useTransaction<string>());
    const action = deferred<string>();
    act(() => {
      void result.current.run(() => action.promise);
    });

    act(() => result.current.reset());
    expect(result.current.status).toEqual({ phase: 'wallet' });
    expect(result.current.pending).toBe(true);
  });

  it('takes the hash from a revert error even if the hash was never reported', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransaction<string>());
    const error = new TransactionRevertedError(HASH, minedReceipt('reverted'));

    await act(async () => {
      await result.current.run(async () => {
        throw error;
      });
    });
    expect(result.current.status).toEqual({
      phase: 'failed',
      hash: HASH,
      message: error.message,
    });
  });

  it('takes the hash from a replaced-transaction error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransaction<string>());
    const error = new TransactionReplacedError(HASH, `0x${'ef'.repeat(32)}`);

    await act(async () => {
      await result.current.run(async () => {
        throw error;
      });
    });
    expect(result.current.status).toEqual({
      phase: 'failed',
      hash: HASH,
      message: error.message,
    });
  });

  describe('unconfirmed: sent, receipt unknown', () => {
    it('blocks another send until it is resolved', async () => {
      const { result } = await renderUnconfirmed();
      expect(result.current.pending).toBe(false);
      expect(result.current.canRun).toBe(false);

      const action = vi.fn(async () => 'again');
      let outcome: unknown = 'not set';
      await act(async () => {
        outcome = await result.current.run(action);
      });
      expect(action).not.toHaveBeenCalled();
      expect(outcome).toBeUndefined();
      expect(result.current.status.phase).toBe('unconfirmed');
    });

    it('is not dismissed by reset() (editing the form)', async () => {
      const { result } = await renderUnconfirmed();
      act(() => result.current.reset());
      expect(result.current.status.phase).toBe('unconfirmed');
      expect(result.current.canRun).toBe(false);
    });

    it('Check again: a successful receipt confirms it and refreshes', async () => {
      const fromReceipt = vi.fn(() => 'from receipt');
      const { result, onSettled } = await renderUnconfirmed(fromReceipt);
      const mined = minedReceipt('success');
      vi.mocked(findTransactionReceipt).mockResolvedValue(mined);

      await act(async () => {
        await result.current.checkAgain();
      });

      expect(findTransactionReceipt).toHaveBeenCalledExactlyOnceWith(HASH);
      expect(fromReceipt).toHaveBeenCalledExactlyOnceWith(mined);
      expect(result.current.status).toEqual({
        phase: 'confirmed',
        hash: HASH,
        result: 'from receipt',
      });
      expect(onSettled).toHaveBeenCalledOnce();
      expect(result.current.canRun).toBe(true);
    });

    it('Check again: a reverted receipt fails it, with the hash', async () => {
      const { result, onSettled } = await renderUnconfirmed();
      vi.mocked(findTransactionReceipt).mockResolvedValue(minedReceipt('reverted'));

      await act(async () => {
        await result.current.checkAgain();
      });

      expect(result.current.status).toEqual({
        phase: 'failed',
        hash: HASH,
        message: 'The transaction failed on-chain, so nothing changed.',
      });
      expect(onSettled).toHaveBeenCalledOnce();
      expect(result.current.canRun).toBe(true);
    });

    it('Check again: no receipt yet keeps it unconfirmed, with a note', async () => {
      const { result, onSettled } = await renderUnconfirmed();
      vi.mocked(findTransactionReceipt).mockResolvedValue(undefined);

      await act(async () => {
        await result.current.checkAgain();
      });

      expect(result.current.status).toMatchObject({
        phase: 'unconfirmed',
        hash: HASH,
        failedChecks: 1,
      });
      expect(onSettled).not.toHaveBeenCalled();
      expect(result.current.canRun).toBe(false);
    });

    it('Check again: a failed lookup keeps it unconfirmed and is logged', async () => {
      const { result } = await renderUnconfirmed();
      const rpcDown = new Error('fetch failed');
      vi.mocked(findTransactionReceipt).mockRejectedValue(rpcDown);

      await act(async () => {
        await result.current.checkAgain();
      });

      expect(result.current.status).toMatchObject({
        phase: 'unconfirmed',
        failedChecks: 1,
      });
      expect(console.error).toHaveBeenLastCalledWith(
        'Checking the transaction again failed',
        HASH,
        rpcDown,
      );
    });

    it('Check again: an unreadable result maps to unreadable', async () => {
      const unreadable = new ResultUnreadableError(HASH, 'You played, but...');
      const { result } = await renderUnconfirmed(() => {
        throw unreadable;
      });
      vi.mocked(findTransactionReceipt).mockResolvedValue(minedReceipt('success'));

      await act(async () => {
        await result.current.checkAgain();
      });

      expect(result.current.status).toEqual({
        phase: 'unreadable',
        hash: HASH,
        message: 'You played, but...',
      });
      expect(result.current.canRun).toBe(true);
    });

    it('Check again: any other error reading a mined result is unreadable, not failed', async () => {
      const bug = new TypeError('cannot read logs');
      const { result } = await renderUnconfirmed(() => {
        throw bug;
      });
      vi.mocked(findTransactionReceipt).mockResolvedValue(minedReceipt('success'));

      await act(async () => {
        await result.current.checkAgain();
      });

      expect(result.current.status).toEqual({
        phase: 'unreadable',
        hash: HASH,
        message:
          "The transaction went through, but its result couldn't be read. Reload to see the latest data.",
      });
      expect(console.error).toHaveBeenCalledWith(
        'Reading the transaction result failed',
        HASH,
        bug,
      );
    });

    it('Check again: a double click looks the receipt up once', async () => {
      const { result } = await renderUnconfirmed();
      const lookup = deferred<TransactionReceipt | undefined>();
      vi.mocked(findTransactionReceipt).mockReturnValue(lookup.promise);

      let first!: Promise<void>;
      act(() => {
        first = result.current.checkAgain();
        void result.current.checkAgain();
      });
      expect(result.current.checking).toBe(true);

      await act(async () => {
        lookup.resolve(undefined);
        await first;
      });
      expect(findTransactionReceipt).toHaveBeenCalledOnce();
      expect(result.current.checking).toBe(false);
    });

    it('counts each failed check, so each one is announced', async () => {
      const { result } = await renderUnconfirmed();
      vi.mocked(findTransactionReceipt).mockResolvedValue(undefined);

      await act(async () => {
        await result.current.checkAgain();
      });
      await act(async () => {
        await result.current.checkAgain();
      });
      expect(result.current.status).toMatchObject({
        phase: 'unconfirmed',
        failedChecks: 2,
      });
    });
  });

  describe('unconfirmed across remounts (keyed by account and write)', () => {
    const A = '0xaaaa:transfer';
    const B = '0xbbbb:transfer';

    it('stays blocked for its account only, and Check again still works', async () => {
      const { result, rerender } = await renderUnconfirmed(undefined, A);
      expect(result.current.canRun).toBe(false);

      rerender({ writeKey: B });
      expect(result.current.status).toEqual({ phase: 'idle' });
      expect(result.current.canRun).toBe(true);

      rerender({ writeKey: A });
      expect(result.current.status).toMatchObject({ phase: 'unconfirmed', hash: HASH });
      expect(result.current.canRun).toBe(false);

      vi.mocked(findTransactionReceipt).mockResolvedValue(minedReceipt('success'));
      await act(async () => {
        await result.current.checkAgain();
      });
      expect(result.current.status).toMatchObject({ phase: 'confirmed', hash: HASH });
      expect(result.current.canRun).toBe(true);
    });

    it('stays blocked when the card unmounts and mounts again', async () => {
      const { unmount } = await renderUnconfirmed(undefined, A);
      unmount();

      const { result } = renderHook(() => useTransaction<string>(A));
      expect(result.current.status).toMatchObject({ phase: 'unconfirmed', hash: HASH });
      expect(result.current.canRun).toBe(false);

      const action = vi.fn(async () => 'again');
      await act(async () => {
        await result.current.run(action);
      });
      expect(action).not.toHaveBeenCalled();
    });

    it('blocks a remounted card while the first send is still in flight', async () => {
      const first = renderHook(() => useTransaction<string>(A));
      const action = deferred<string>();
      act(() => {
        void first.result.current.run(() => action.promise);
      });
      first.unmount();

      const { result } = renderHook(() => useTransaction<string>(A));
      expect(result.current.canRun).toBe(false);

      act(() => action.resolve('done'));
      await waitFor(() => expect(result.current.canRun).toBe(true));
    });

    it('a card remounted mid-run shows the write in flight, then its outcome', async () => {
      const first = renderHook(() => useTransaction<string>(A));
      const action = deferred<string>();
      let ctx!: TxContext;
      act(() => {
        void first.result.current.run((tx) => {
          ctx = tx;
          return action.promise;
        });
      });
      act(() => ctx.onSubmitted(HASH));
      first.unmount();

      const { result } = renderHook(() => useTransaction<string>(A));
      expect(result.current.status).toEqual({ phase: 'pending', hash: HASH });
      expect(result.current.pending).toBe(true);

      await act(async () => {
        action.resolve('done');
      });
      await waitFor(() =>
        expect(result.current.status).toEqual({
          phase: 'confirmed',
          hash: HASH,
          result: 'done',
        }),
      );
      expect(result.current.pending).toBe(false);
      expect(result.current.canRun).toBe(true);
    });

    it('a card remounted mid-run shows a rejected prompt', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const first = renderHook(() => useTransaction<string>(A));
      const action = deferred<string>();
      act(() => {
        void first.result.current.run(() => action.promise);
      });
      first.unmount();

      const { result } = renderHook(() => useTransaction<string>(A));
      expect(result.current.status).toEqual({ phase: 'wallet' });

      await act(async () => {
        action.reject(new UserRejectedRequestError(new Error('User denied')));
      });
      await waitFor(() => expect(result.current.status.phase).toBe('rejected'));
      expect(result.current.canRun).toBe(true);
    });

    it('a card remounted mid-Check again shows the check, then its outcome', async () => {
      const { unmount } = await renderUnconfirmed(() => 'from receipt', A);
      const lookup = deferred<TransactionReceipt | undefined>();
      vi.mocked(findTransactionReceipt).mockReturnValue(lookup.promise);
      const { result: firstResult } = renderHook(() => useTransaction<string>(A));
      let check!: Promise<void>;
      act(() => {
        check = firstResult.current.checkAgain();
      });
      unmount();

      const { result } = renderHook(() => useTransaction<string>(A));
      expect(result.current.checking).toBe(true);

      await act(async () => {
        lookup.resolve(minedReceipt('success'));
        await check;
      });
      expect(result.current.status).toEqual({
        phase: 'confirmed',
        hash: HASH,
        result: 'from receipt',
      });
      expect(result.current.checking).toBe(false);
      expect(result.current.canRun).toBe(true);
    });

    // A card that unmounts takes its settled outcome with it, so switching
    // accounts away and back doesn't show an old "confirmed" or "failed".
    // Deferred a microtask: StrictMode's unmount-and-remount keeps it.
    it('drops a settled outcome when its card unmounts', async () => {
      const first = renderHook(() => useTransaction<string>(A));
      await act(async () => {
        await first.result.current.run(async () => 'done');
      });
      first.unmount();
      await act(async () => {});

      const { result } = renderHook(() => useTransaction<string>(A));
      expect(result.current.status).toEqual({ phase: 'idle' });
      expect(getPendingWrite(A)).toBeUndefined();
    });

    it('shows an outcome that settled while no card was mounted, once', async () => {
      const first = renderHook(() => useTransaction<string>(A));
      const action = deferred<string>();
      act(() => {
        void first.result.current.run(() => action.promise);
      });
      first.unmount();
      await act(async () => {
        action.resolve('done');
      });
      await act(async () => {});

      const second = renderHook(() => useTransaction<string>(A), {
        wrapper: StrictMode,
      });
      await act(async () => {});
      expect(second.result.current.status).toEqual({ phase: 'confirmed', result: 'done' });

      second.unmount();
      await act(async () => {});
      expect(getPendingWrite(A)).toBeUndefined();
    });

    it('keeps an unconfirmed write when its card unmounts', async () => {
      const { unmount } = await renderUnconfirmed(undefined, A);
      expect(getPendingWrite(A)?.lock).toBe('idle');
      unmount();
      await act(async () => {});
      // Kept even though nothing is in flight: it must stay blocked.
      expect(getPendingWrite(A)?.lock).toBe('idle');
      expect(getPendingWrite(A)?.outcome).toMatchObject({
        phase: 'unconfirmed',
        hash: HASH,
      });
    });

    it('keeps the outcome while another card still shows it', async () => {
      const first = renderHook(() => useTransaction<string>(A));
      const second = renderHook(() => useTransaction<string>(A));
      await act(async () => {
        await first.result.current.run(async () => 'done');
      });
      first.unmount();
      await act(async () => {});
      expect(second.result.current.status).toEqual({ phase: 'confirmed', result: 'done' });
    });

    // Mined but unreadable, or mined and failed: the next card must still
    // say so, or it would invite sending the same thing again.
    it('keeps an unreadable outcome across a remount until dismissed', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const first = renderHook(() => useTransaction<string>(A));
      await act(async () => {
        await first.result.current.run(async ({ onSubmitted }) => {
          onSubmitted(HASH);
          throw new ResultUnreadableError(HASH, 'You played, but...');
        });
      });
      first.unmount();
      await act(async () => {});

      const { result } = renderHook(() => useTransaction<string>(A));
      expect(result.current.status).toMatchObject({ phase: 'unreadable', hash: HASH });
      act(() => result.current.reset());
      expect(result.current.status).toEqual({ phase: 'idle' });
    });

    it('keeps a failed outcome that has a hash across a remount', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const first = renderHook(() => useTransaction<string>(A));
      await act(async () => {
        await first.result.current.run(async () => {
          throw new TransactionRevertedError(HASH, minedReceipt('reverted'));
        });
      });
      first.unmount();
      await act(async () => {});

      const { result } = renderHook(() => useTransaction<string>(A));
      expect(result.current.status).toMatchObject({ phase: 'failed', hash: HASH });
    });

    it('drops an old outcome that settled while no card was mounted', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const first = renderHook(() => useTransaction<string>(A));
        const action = deferred<string>();
        act(() => {
          void first.result.current.run(() => action.promise);
        });
        first.unmount();
        await act(async () => {
          action.resolve('done');
        });
        await act(async () => {});

        vi.setSystemTime(Date.now() + 10 * 60_000);
        const { result } = renderHook(() => useTransaction<string>(A));
        await act(async () => {});
        expect(result.current.status).toEqual({ phase: 'idle' });
        expect(getPendingWrite(A)).toBeUndefined();
      } finally {
        vi.useRealTimers();
      }
    });

    it('Check again after a remount refreshes the same counterparties', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const MEMBER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
      const first = renderHook(() => useTransaction<string>(A));
      const runSettled = vi.fn(async () => {});
      await act(async () => {
        await first.result.current.run(
          async ({ onSubmitted }) => {
            onSubmitted(HASH);
            throw new ReceiptUnavailableError(HASH, new Error('timeout'));
          },
          runSettled,
          undefined,
          [MEMBER],
        );
      });
      first.unmount();

      const { result } = renderHook(() => useTransaction<string>(A));
      vi.mocked(findTransactionReceipt).mockResolvedValue(minedReceipt('success'));
      const onSettled = vi.fn(async () => {});
      await act(async () => {
        await result.current.checkAgain({ onSettled });
      });
      expect(onSettled).toHaveBeenCalledExactlyOnceWith({ also: [MEMBER] });
    });

    it("Check again after a remount uses the current card's callbacks", async () => {
      const { unmount } = await renderUnconfirmed(() => 'old card', A);
      unmount();
      const { result } = renderHook(() => useTransaction<string>(A));
      vi.mocked(findTransactionReceipt).mockResolvedValue(minedReceipt('success'));
      const onSettled = vi.fn(async () => {});

      await act(async () => {
        await result.current.checkAgain({ onSettled, fromReceipt: () => 'new card' });
      });
      expect(onSettled).toHaveBeenCalledOnce();
      expect(result.current.status).toEqual({
        phase: 'confirmed',
        hash: HASH,
        result: 'new card',
      });
    });
  });

  it('passes the counterparties to the refresh after a run', async () => {
    const MEMBER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
    const { result } = renderHook(() => useTransaction<string>());
    const onSettled = vi.fn(async () => {});
    await act(async () => {
      await result.current.run(async () => 'done', onSettled, undefined, [MEMBER]);
    });
    expect(onSettled).toHaveBeenCalledExactlyOnceWith({ also: [MEMBER] });
  });

  it('drops an unconfirmed unkeyed write once its card is gone', async () => {
    const { unmount } = await renderUnconfirmed();
    expect(pendingWritesForTests.count()).toBe(1);
    unmount();
    await act(async () => {});
    expect(pendingWritesForTests.count()).toBe(0);
  });

  it('leaves nothing behind for an unkeyed write whose card is gone', async () => {
    const first = renderHook(() => useTransaction<string>());
    const action = deferred<string>();
    act(() => {
      void first.result.current.run(() => action.promise);
    });
    expect(pendingWritesForTests.count()).toBe(1);
    first.unmount();
    await act(async () => {
      action.resolve('done');
    });
    await act(async () => {});
    expect(pendingWritesForTests.count()).toBe(0);
  });

  it("doesn't refresh after an unconfirmed write, so Check again isn't blocked by it", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransaction<string>());
    // A refresh that would never finish (a stalled RPC).
    const onSettled = vi.fn(() => new Promise<void>(() => {}));

    await act(async () => {
      await result.current.run(async ({ onSubmitted }) => {
        onSubmitted(HASH);
        throw new ReceiptUnavailableError(HASH, new Error('timeout'));
      }, onSettled);
    });
    expect(onSettled).not.toHaveBeenCalled();
    expect(result.current.pending).toBe(false);

    vi.mocked(findTransactionReceipt).mockResolvedValue(undefined);
    await act(async () => {
      await result.current.checkAgain();
    });
    expect(findTransactionReceipt).toHaveBeenCalledOnce();
    expect(result.current.status).toMatchObject({
      phase: 'unconfirmed',
      failedChecks: 1,
    });
  });
});
