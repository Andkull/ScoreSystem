import { act, renderHook, waitFor } from '@testing-library/react';
import { BaseError, type Address } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import type { PlayerData } from '../blockchain/contractFunctions';
import { getLatestBlockNumber, getPlayerData } from '../blockchain/contractFunctions';
import { createQueryWrapper } from '../test/queryWrapper';
import { useTransaction } from './useTransaction';
import { usePlayerData } from './usePlayerData';
import { playerData } from '../test/fixtures';

vi.mock('../blockchain/contractFunctions', () => ({
  getPlayerData: vi.fn(),
  getLatestBlockNumber: vi.fn(),
}));

const ALICE: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const BOB: Address = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

function player(score: bigint): PlayerData {
  return playerData({ score });
}

describe('usePlayerData', () => {
  it('loads nothing without an address', () => {
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(() => usePlayerData(undefined), { wrapper });
    expect(result.current.player).toBeUndefined();
    expect(getPlayerData).not.toHaveBeenCalled();
  });

  it('loads the player for an address', async () => {
    vi.mocked(getPlayerData).mockResolvedValue(player(18n));
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(() => usePlayerData(ALICE), { wrapper });

    await waitFor(() => expect(result.current.player?.score).toBe(18n));
    expect(getPlayerData).toHaveBeenCalledWith(ALICE);
  });

  it('re-reads every 30 s, to catch up on events live updates missed', async () => {
    // Only setInterval (TanStack's refetchInterval). No waitFor here: both
    // Testing Library's and Vitest's would poll or advance the fake clock.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    // TanStack notifies on a (real) zero timeout: let a few pass.
    const settle = () =>
      act(async () => {
        for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
      });
    try {
      vi.mocked(getPlayerData).mockResolvedValueOnce(player(18n));
      vi.mocked(getPlayerData).mockResolvedValueOnce(player(23n));
      const { wrapper } = createQueryWrapper();
      const { result } = renderHook(() => usePlayerData(ALICE), { wrapper });
      await settle();
      expect(result.current.player?.score).toBe(18n);

      await act(async () => vi.advanceTimersByTime(29_999));
      expect(getPlayerData).toHaveBeenCalledTimes(1);
      await act(async () => vi.advanceTimersByTime(1));
      await settle();
      expect(getPlayerData).toHaveBeenCalledTimes(2);
      expect(result.current.player?.score).toBe(23n);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never shows the previous address while the new one loads', async () => {
    vi.mocked(getPlayerData).mockImplementation(async (address) =>
      address === ALICE ? player(18n) : new Promise<PlayerData>(() => {}),
    );
    const { wrapper } = createQueryWrapper();
    const { result, rerender } = renderHook(
      ({ address }) => usePlayerData(address),
      { wrapper, initialProps: { address: ALICE } },
    );
    await waitFor(() => expect(result.current.player?.score).toBe(18n));

    rerender({ address: BOB });
    expect(result.current.player).toBeUndefined();
  });

  it('turns a failed read into a message', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new BaseError('Could not reach the node');
    vi.mocked(getPlayerData).mockRejectedValue(failure);
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(() => usePlayerData(ALICE), { wrapper });

    await waitFor(() =>
      expect(result.current.error).toBe('Could not reach the node'),
    );
    expect(result.current.player).toBeUndefined();
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      'Chain read failed',
      ['player', ALICE],
      failure,
    );
  });

  it('drops the old data when a refresh fails, so nothing stale stays usable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new BaseError('Could not reach the node');
    vi.mocked(getPlayerData).mockResolvedValueOnce(player(10n));
    vi.mocked(getPlayerData).mockRejectedValueOnce(failure);
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(() => usePlayerData(ALICE), { wrapper });
    await waitFor(() => expect(result.current.player?.score).toBe(10n));

    await act(() => result.current.refresh({ throwOnError: false }));

    expect(result.current.player).toBeUndefined();
    expect(result.current.error).toBe('Could not reach the node');
  });

  // Nothing refetches a failed read by itself (no polling, no refetch on
  // focus), so refresh is the recovery path the profile's Retry uses.
  it('recovers from a failed read when refreshed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(getPlayerData).mockRejectedValueOnce(
      new BaseError('Could not reach the node'),
    );
    vi.mocked(getPlayerData).mockResolvedValueOnce(player(12n));
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(() => usePlayerData(ALICE), { wrapper });
    await waitFor(() => expect(result.current.error).toBeDefined());

    await act(() => result.current.refresh({ throwOnError: false }));

    expect(result.current.error).toBeUndefined();
    expect(result.current.player?.score).toBe(12n);
  });

  // TanStack resets a never-loaded query to "pending" when it refetches,
  // which would unmount the error (and the Retry button) mid-retry.
  it('keeps showing the error while a retry is in flight', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(getPlayerData).mockRejectedValueOnce(new BaseError('down'));
    vi.mocked(getPlayerData).mockReturnValueOnce(new Promise(() => {}));
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(() => usePlayerData(ALICE), { wrapper });
    await waitFor(() => expect(result.current.error).toBe('down'));

    act(() => {
      void result.current.refresh();
    });

    await waitFor(() => expect(getPlayerData).toHaveBeenCalledTimes(2));
    expect(result.current.error).toBe('down');
    expect(result.current.player).toBeUndefined();
  });

  it("doesn't carry one address's error over to the next", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(getPlayerData).mockImplementation(async (address) => {
      if (address === ALICE) throw new BaseError('down');
      return new Promise<PlayerData>(() => {});
    });
    const { wrapper } = createQueryWrapper();
    const { result, rerender } = renderHook(
      ({ address }) => usePlayerData(address),
      { wrapper, initialProps: { address: ALICE } },
    );
    await waitFor(() => expect(result.current.error).toBe('down'));

    rerender({ address: BOB });

    expect(result.current.error).toBeUndefined();
  });

  it('does not refetch when the window regains focus', async () => {
    vi.mocked(getPlayerData).mockResolvedValue(player(10n));
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(() => usePlayerData(ALICE), { wrapper });
    await waitFor(() => expect(result.current.player?.score).toBe(10n));

    // A wallet popup closing focuses the window again.
    act(() => {
      window.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(getPlayerData).toHaveBeenCalledOnce();
  });

  it('refresh resolves only once the fresh data is in', async () => {
    vi.mocked(getPlayerData).mockResolvedValueOnce(player(10n));
    vi.mocked(getPlayerData).mockResolvedValueOnce(player(20n));
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(() => usePlayerData(ALICE), { wrapper });
    await waitFor(() => expect(result.current.player?.score).toBe(10n));

    await act(() => result.current.refresh());
    expect(result.current.player?.score).toBe(20n);
  });

  it('refresh after a write also updates every other player on screen', async () => {
    // Alice sends points to Bob: Alice's refresh must update Bob's lookup too.
    const scores: Record<Address, bigint> = { [ALICE]: 50n, [BOB]: 0n };
    vi.mocked(getPlayerData).mockImplementation(async (address) =>
      player(scores[address]),
    );
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(
      () => ({ alice: usePlayerData(ALICE), bob: usePlayerData(BOB) }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.bob.player?.score).toBe(0n));

    scores[ALICE] = 30n;
    scores[BOB] = 20n;
    await act(() => result.current.alice.refresh());

    expect(result.current.alice.player?.score).toBe(30n);
    expect(result.current.bob.player?.score).toBe(20n);
  });

  // useTransaction shows "Confirmed, but the page couldn't refresh" only if
  // the refresh it awaits rejects; TanStack's invalidateQueries doesn't by
  // default.
  it('refresh rejects when a refetch fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new BaseError('Could not reach the node');
    vi.mocked(getPlayerData).mockResolvedValueOnce(player(10n));
    vi.mocked(getPlayerData).mockRejectedValueOnce(failure);
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(() => usePlayerData(ALICE), { wrapper });
    await waitFor(() => expect(result.current.player?.score).toBe(10n));

    await act(async () => {
      await expect(result.current.refresh()).rejects.toBe(failure);
    });
    expect(result.current.error).toBe('Could not reach the node');
  });

  // An unrelated player on screen (e.g. the admin's looked-up member) failing
  // to refetch must not make a write say the page couldn't refresh.
  it("refresh ignores a failed refetch of a player the write didn't touch", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let bobFails = false;
    vi.mocked(getPlayerData).mockImplementation(async (address) => {
      if (address === BOB && bobFails) throw new BaseError('down');
      return player(10n);
    });
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(
      () => ({ alice: usePlayerData(ALICE), bob: usePlayerData(BOB) }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.bob.player?.score).toBe(10n));

    bobFails = true;
    await act(async () => {
      await expect(result.current.alice.refresh()).resolves.toBeUndefined();
    });
    // Bob's failure is still shown where Bob is shown.
    expect(result.current.bob.error).toBe('down');
  });

  it('refresh rejects when a player the write touched fails to refetch', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new BaseError('down');
    let bobFails = false;
    vi.mocked(getPlayerData).mockImplementation(async (address) => {
      if (address === BOB && bobFails) throw failure;
      return player(10n);
    });
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(
      () => ({ alice: usePlayerData(ALICE), bob: usePlayerData(BOB) }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.bob.player?.score).toBe(10n));

    bobFails = true;
    // Alice sent points to Bob, in any letter case.
    const recipient = BOB.toLowerCase() as Address;
    await act(async () => {
      await expect(
        result.current.alice.refresh({ also: [recipient] }),
      ).rejects.toBe(failure);
    });
  });

  it('a write whose refresh fails is shown as confirmed, refresh failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new BaseError('Could not reach the node');
    vi.mocked(getPlayerData).mockResolvedValueOnce(player(10n));
    vi.mocked(getPlayerData).mockRejectedValueOnce(failure);
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(
      () => ({
        data: usePlayerData(ALICE),
        tx: useTransaction<string>(),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.data.player?.score).toBe(10n));

    await act(async () => {
      await result.current.tx.run(async () => 'done', result.current.data.refresh);
    });

    expect(result.current.tx.status).toEqual({
      phase: 'confirmed',
      result: 'done',
      refreshFailed: true,
    });
    expect(result.current.tx.pending).toBe(false);
  });

  // The reveal window countdown (#18) needs the chain's block number, but
  // only while a commit is waiting to be revealed.
  describe('latest block', () => {
    const committed = () =>
      playerData({
        commitHash: `0x${'cc'.repeat(32)}`,
        commitBlock: 40n,
        revealDeadlineBlock: 296n,
      });

    it('is not read without a pending commit', async () => {
      vi.mocked(getPlayerData).mockResolvedValue(player(10n));
      const { wrapper } = createQueryWrapper();
      const { result } = renderHook(() => usePlayerData(ALICE), { wrapper });
      await waitFor(() => expect(result.current.player?.score).toBe(10n));

      await act(() => result.current.refresh());
      expect(getLatestBlockNumber).not.toHaveBeenCalled();
      expect(result.current.latestBlock).toBeUndefined();
    });

    it('is read while a commit is pending', async () => {
      vi.mocked(getPlayerData).mockResolvedValue(committed());
      vi.mocked(getLatestBlockNumber).mockResolvedValue(42n);
      const { wrapper } = createQueryWrapper();
      const { result } = renderHook(() => usePlayerData(ALICE), { wrapper });

      await waitFor(() => expect(result.current.latestBlock).toBe(42n));
    });

    it('is read again on refresh', async () => {
      vi.mocked(getPlayerData).mockResolvedValue(committed());
      vi.mocked(getLatestBlockNumber).mockResolvedValueOnce(42n).mockResolvedValueOnce(43n);
      const { wrapper } = createQueryWrapper();
      const { result } = renderHook(() => usePlayerData(ALICE), { wrapper });
      await waitFor(() => expect(result.current.latestBlock).toBe(42n));

      await act(() => result.current.refresh());
      // Not awaited by refresh (see below), so it lands on its own.
      await waitFor(() => expect(result.current.latestBlock).toBe(43n));
    });

    // The write's lock is held until refresh resolves: a slow block read
    // (only a countdown) must not keep the buttons busy.
    it("doesn't hold refresh while the block number is read", async () => {
      vi.mocked(getPlayerData).mockResolvedValue(committed());
      vi.mocked(getLatestBlockNumber)
        .mockResolvedValueOnce(42n)
        .mockReturnValueOnce(new Promise<bigint>(() => {}));
      const { wrapper } = createQueryWrapper();
      const { result } = renderHook(() => usePlayerData(ALICE), { wrapper });
      await waitFor(() => expect(result.current.latestBlock).toBe(42n));

      let done = false;
      await act(async () => {
        await Promise.race([
          result.current.refresh().then(() => {
            done = true;
          }),
          new Promise((resolve) => setTimeout(resolve, 200)),
        ]);
      });
      expect(done).toBe(true);
      expect(getLatestBlockNumber).toHaveBeenCalledTimes(2);
    });

    it('polls while the commit can still be revealed, and stops once it expired', async () => {
      vi.mocked(getPlayerData).mockResolvedValue(committed());
      vi.mocked(getLatestBlockNumber).mockResolvedValue(42n);
      const { client, wrapper } = createQueryWrapper();
      const { result, rerender } = renderHook(({ address }) => usePlayerData(address), {
        wrapper,
        initialProps: { address: ALICE },
      });
      await waitFor(() => expect(result.current.latestBlock).toBe(42n));
      const interval = () =>
        client.getQueryCache().find({ queryKey: ['blockNumber'] })?.observers[0]?.options
          .refetchInterval;
      expect(interval()).toBe(12_000);

      vi.mocked(getPlayerData).mockResolvedValue({ ...committed(), commitExpired: true });
      await act(() => result.current.refresh());
      rerender({ address: ALICE });
      expect(interval()).toBe(false);
    });

    // A stale count would keep ticking down from a block number that is no
    // longer being updated.
    it('is unknown again once reading it fails', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(getPlayerData).mockResolvedValue(committed());
      // The first read works; every later one (the refresh, any poll) fails.
      vi.mocked(getLatestBlockNumber)
        .mockRejectedValue(new BaseError('down'))
        .mockResolvedValueOnce(42n);
      const { wrapper } = createQueryWrapper();
      const { result } = renderHook(() => usePlayerData(ALICE), { wrapper });
      await waitFor(() => expect(result.current.latestBlock).toBe(42n));

      await act(() => result.current.refresh());
      await waitFor(() => expect(result.current.latestBlock).toBeUndefined());
    });

    // A write's refresh must not read as failed because only the block
    // number (a countdown) couldn't be read.
    it("doesn't make refresh reject when it can't be read", async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(getPlayerData).mockResolvedValue(committed());
      const failure = new BaseError('down');
      vi.mocked(getLatestBlockNumber).mockResolvedValueOnce(42n).mockRejectedValueOnce(failure);
      const { wrapper } = createQueryWrapper();
      const { result } = renderHook(() => usePlayerData(ALICE), { wrapper });
      await waitFor(() => expect(result.current.latestBlock).toBe(42n));

      await act(async () => {
        await expect(result.current.refresh()).resolves.toBeUndefined();
      });
      expect(getLatestBlockNumber).toHaveBeenCalledTimes(2);
      await waitFor(() =>
        expect(console.error).toHaveBeenCalledWith('Chain read failed', ['blockNumber'], failure),
      );
    });
  });
});
