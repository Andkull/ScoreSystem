import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { UserFacingError } from '../blockchain/errors';
import { useTransaction } from './useTransaction';

// A promise the test resolves by hand, to observe in-between states.
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('useTransaction', () => {
  it('is pending while the action runs and returns its result', async () => {
    const { result } = renderHook(() => useTransaction());
    const action = deferred<string>();

    let run!: Promise<string | undefined>;
    act(() => {
      run = result.current.run(() => action.promise);
    });
    expect(result.current.pending).toBe(true);

    let outcome: string | undefined;
    await act(async () => {
      action.resolve('receipt');
      outcome = await run;
    });
    expect(outcome).toBe('receipt');
    expect(result.current.pending).toBe(false);
    expect(result.current.error).toBeUndefined();
  });

  it('stays pending until the refresh after the action has finished', async () => {
    const { result } = renderHook(() => useTransaction());
    const refresh = deferred();
    const onSettled = vi.fn(() => refresh.promise);

    let run!: Promise<unknown>;
    act(() => {
      run = result.current.run(async () => 'done', onSettled);
    });

    // The action is done and the refresh has started but not finished.
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
    expect(result.current.pending).toBe(true);

    await act(async () => {
      refresh.resolve();
      await run;
    });
    expect(result.current.pending).toBe(false);
  });

  it('turns a failure into a message, returns undefined and still refreshes', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransaction());
    const refresh = vi.fn(async () => {});
    const failure = new UserFacingError('Connect your wallet first');

    let outcome: unknown = 'not set';
    await act(async () => {
      outcome = await result.current.run(async () => {
        throw failure;
      }, refresh);
    });

    expect(outcome).toBeUndefined();
    expect(result.current.error).toBe('Connect your wallet first');
    expect(result.current.pending).toBe(false);
    expect(refresh).toHaveBeenCalledOnce();
    // The failure is logged, and nothing else (e.g. React warnings) is hidden.
    expect(console.error).toHaveBeenCalledExactlyOnceWith(failure);
  });

  it('clears the previous error when a new run starts', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransaction());

    const failure = new UserFacingError('first failure');
    await act(async () => {
      await result.current.run(async () => {
        throw failure;
      });
    });
    expect(result.current.error).toBe('first failure');

    await act(async () => {
      await result.current.run(async () => 'ok');
    });
    expect(result.current.error).toBeUndefined();
    expect(console.error).toHaveBeenCalledExactlyOnceWith(failure);
  });
});
