import { act, renderHook, waitFor } from '@testing-library/react';
import { UserRejectedRequestError, type Hash } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import { UserFacingError } from '../blockchain/errors';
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
    vi.spyOn(console, 'error').mockImplementation(() => {});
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
    expect(refresh).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledExactlyOnceWith(rejection);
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
    expect(result.current.status).toEqual({ phase: 'confirmed', result: 'receipt' });
    // The refresh error is logged rather than lost.
    expect(console.error).toHaveBeenCalledExactlyOnceWith(refreshError);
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
    expect(console.error).toHaveBeenNthCalledWith(2, refreshError);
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
});
