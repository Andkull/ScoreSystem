import { useQuery } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { BaseError, HttpRequestError } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import { getGameConfig } from '../blockchain/contractFunctions';
import { createQueryWrapper } from '../test/queryWrapper';
import { useGameConfig } from './useGameConfig';

vi.mock('../blockchain/contractFunctions', () => ({
  getGameConfig: vi.fn(),
}));

const CONFIG = {
  owner: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
  cooldownTime: 86_400n,
  tshirtCost: 50n,
  winReward: 7n,
  maxAdminGrant: 50n,
} as const;

function nodeDown() {
  return new HttpRequestError({
    url: 'http://127.0.0.1:8545',
    cause: new TypeError('fetch failed'),
  });
}

// Another read on the page, such as usePlayerData's.
function useQueryFor(queryFn: () => Promise<unknown>) {
  useQuery({ queryKey: ['other'], queryFn });
}

describe('useGameConfig', () => {
  it('returns the config once loaded', async () => {
    vi.mocked(getGameConfig).mockResolvedValue(CONFIG);
    const { wrapper } = createQueryWrapper();

    const { result } = renderHook(() => useGameConfig(), { wrapper });

    await waitFor(() => expect(result.current.config).toEqual(CONFIG));
    expect(result.current.error).toBeUndefined();
  });

  // The admin panel is gated on this read, so a failure must leave a trace
  // instead of silently hiding the panel from the real owner. The shared query
  // client logs it with the query key.
  it('logs a failed config read once, with its key', async () => {
    const failure = new Error('owner() reverted');
    vi.mocked(getGameConfig).mockRejectedValue(failure);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { wrapper } = createQueryWrapper();

    const { result, rerender } = renderHook(() => useGameConfig(), { wrapper });

    await waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith(
        'Chain read failed',
        ['gameConfig'],
        failure,
      ),
    );
    rerender();
    expect(consoleError).toHaveBeenCalledOnce();
    expect(result.current.config).toBeUndefined();
    consoleError.mockRestore();
  });

  it('reports a failed read in plain words', async () => {
    vi.mocked(getGameConfig).mockRejectedValue(new BaseError('owner() reverted'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { wrapper } = createQueryWrapper();

    const { result } = renderHook(() => useGameConfig(), { wrapper });

    await waitFor(() =>
      expect(result.current.error).toEqual({
        unreachable: false,
        message: 'owner() reverted',
        attempt: 1,
      }),
    );
    vi.mocked(console.error).mockRestore();
  });

  it('flags an unreachable node', async () => {
    vi.mocked(getGameConfig).mockRejectedValue(nodeDown());
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { wrapper } = createQueryWrapper();

    const { result } = renderHook(() => useGameConfig(), { wrapper });

    await waitFor(() => expect(result.current.error?.unreachable).toBe(true));
    vi.mocked(console.error).mockRestore();
  });

  it('retries, and clears the error once the node answers', async () => {
    vi.mocked(getGameConfig)
      .mockRejectedValueOnce(nodeDown())
      .mockResolvedValueOnce(CONFIG);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { wrapper } = createQueryWrapper();

    const { result } = renderHook(() => useGameConfig(), { wrapper });
    await waitFor(() => expect(result.current.error).toBeDefined());
    expect(result.current.retrying).toBe(false);

    act(() => {
      void result.current.retry();
    });
    await waitFor(() => expect(result.current.config).toEqual(CONFIG));
    expect(result.current.error).toBeUndefined();
    expect(result.current.retrying).toBe(false);
    vi.mocked(console.error).mockRestore();
  });

  it('retries the other failed reads too, since a down node fails them all', async () => {
    vi.mocked(getGameConfig).mockRejectedValue(nodeDown());
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { client, wrapper } = createQueryWrapper();
    const playerRead = vi.fn().mockRejectedValue(nodeDown());

    const { result } = renderHook(
      () => {
        useQueryFor(playerRead);
        return useGameConfig();
      },
      { wrapper },
    );
    await waitFor(() => expect(result.current.error).toBeDefined());
    await waitFor(() =>
      expect(client.getQueryState(['other'])?.status).toBe('error'),
    );
    playerRead.mockClear();

    await act(() => result.current.retry());

    expect(playerRead).toHaveBeenCalledOnce();
    vi.mocked(console.error).mockRestore();
  });

  // The page keys its alert on this, so a retry that fails again is
  // announced again instead of changing nothing.
  it('counts each failed attempt', async () => {
    vi.mocked(getGameConfig).mockRejectedValue(nodeDown());
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { wrapper } = createQueryWrapper();

    const { result } = renderHook(() => useGameConfig(), { wrapper });
    await waitFor(() => expect(result.current.error?.attempt).toBe(1));

    await act(() => result.current.retry());

    await waitFor(() => expect(result.current.error?.attempt).toBe(2));
    vi.mocked(console.error).mockRestore();
  });

  // A click while a fetch is in flight (e.g. the client's own retry) must
  // wait for that fetch rather than match nothing and resolve at once.
  it('makes a retry pressed mid-fetch wait for that fetch', async () => {
    let finish: (config: typeof CONFIG) => void = () => {};
    vi.mocked(getGameConfig)
      .mockRejectedValueOnce(nodeDown())
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { wrapper } = createQueryWrapper();

    const { result } = renderHook(() => useGameConfig(), { wrapper });
    await waitFor(() => expect(result.current.error).toBeDefined());

    let first: Promise<void> = Promise.resolve();
    act(() => {
      first = result.current.retry();
    });
    await waitFor(() => expect(result.current.retrying).toBe(true));
    // The failure stays on screen while the retry runs (TanStack itself
    // clears it, since this query never had data).
    expect(result.current.error?.unreachable).toBe(true);
    let secondDone = false;
    const second = result.current.retry().then(() => {
      secondDone = true;
    });
    await Promise.resolve();
    expect(secondDone).toBe(false);

    await act(async () => {
      finish(CONFIG);
      await Promise.all([first, second]);
    });
    // Both clicks shared one fetch.
    expect(getGameConfig).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(result.current.config).toEqual(CONFIG));
    expect(result.current.error).toBeUndefined();
  });
});
