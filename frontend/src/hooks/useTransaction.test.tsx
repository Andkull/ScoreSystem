import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useTransaction } from './useTransaction';

// A promise the test resolves or rejects by hand, to observe in-between states.
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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

    await act(async () => {
      action.resolve('receipt');
      await run;
    });
    await expect(run).resolves.toBe('receipt');
    expect(result.current.pending).toBe(false);
    expect(result.current.error).toBeUndefined();
  });

  it('stays pending until the refresh after the action has finished', async () => {
    const { result } = renderHook(() => useTransaction());
    const refresh = deferred();

    let run!: Promise<unknown>;
    await act(async () => {
      run = result.current.run(
        async () => 'done',
        () => refresh.promise,
      );
      // Let the action settle; only the refresh is still outstanding.
      await Promise.resolve();
    });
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

    let outcome: unknown = 'not set';
    await act(async () => {
      outcome = await result.current.run(async () => {
        throw new Error('Connect your wallet first');
      }, refresh);
    });

    expect(outcome).toBeUndefined();
    expect(result.current.error).toBe('Connect your wallet first');
    expect(result.current.pending).toBe(false);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('clears the previous error when a new run starts', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransaction());

    await act(async () => {
      await result.current.run(async () => {
        throw new Error('first failure');
      });
    });
    expect(result.current.error).toBe('first failure');

    await act(async () => {
      await result.current.run(async () => 'ok');
    });
    expect(result.current.error).toBeUndefined();
  });
});
