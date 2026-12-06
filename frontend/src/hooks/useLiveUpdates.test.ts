import { renderHook, waitFor } from '@testing-library/react';
import type { Address } from 'viem';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getPlayerData,
  watchPlayerChanges,
  type PlayerData,
} from '../blockchain/contractFunctions';
import { createQueryWrapper } from '../test/queryWrapper';
import { playerData } from '../test/fixtures';
import { useLiveUpdates } from './useLiveUpdates';
import { usePlayerData } from './usePlayerData';

vi.mock('../blockchain/contractFunctions', () => ({
  getPlayerData: vi.fn(),
  getLatestBlockNumber: vi.fn(),
  watchPlayerChanges: vi.fn(),
}));

const ALICE: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const BOB: Address = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const CAROL: Address = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';

// The callbacks the hook handed to the latest watcher.
function latestWatch() {
  const calls = vi.mocked(watchPlayerChanges).mock.calls;
  const [onPlayers, onError] = calls[calls.length - 1];
  return { onPlayers, onError };
}

// Alice is connected and Bob is on screen (a transfer's recipient lookup).
function renderPage(scores: Map<Address, bigint>) {
  vi.mocked(getPlayerData).mockImplementation(async (address) =>
    playerData({ score: scores.get(address) ?? 0n }),
  );
  const { wrapper } = createQueryWrapper();
  return renderHook(
    ({ account }: { account?: Address }) => {
      useLiveUpdates(account);
      return { alice: usePlayerData(ALICE), bob: usePlayerData(BOB) };
    },
    { wrapper, initialProps: { account: ALICE as Address | undefined } },
  );
}

afterEach(() => {
  vi.mocked(watchPlayerChanges).mockReset();
});

describe('useLiveUpdates', () => {
  it('watches nothing without a connected account', () => {
    const { wrapper } = createQueryWrapper();
    renderHook(() => useLiveUpdates(undefined), { wrapper });
    expect(watchPlayerChanges).not.toHaveBeenCalled();
  });

  it('stops the old watcher on an account switch and on unmount', () => {
    const first = vi.fn();
    const second = vi.fn();
    vi.mocked(watchPlayerChanges).mockReturnValueOnce(first).mockReturnValueOnce(second);
    const { rerender, unmount } = renderPage(new Map());
    expect(watchPlayerChanges).toHaveBeenCalledTimes(1);

    rerender({ account: BOB });
    expect(first).toHaveBeenCalledOnce();
    expect(watchPlayerChanges).toHaveBeenCalledTimes(2);

    unmount();
    expect(second).toHaveBeenCalledOnce();
  });

  it('stops watching when the wallet disconnects', () => {
    const unwatch = vi.fn();
    vi.mocked(watchPlayerChanges).mockReturnValue(unwatch);
    const { rerender } = renderPage(new Map());
    rerender({ account: undefined });
    expect(unwatch).toHaveBeenCalledOnce();
    expect(watchPlayerChanges).toHaveBeenCalledTimes(1);
  });

  it('updates a score changed by someone else, without a reload', async () => {
    vi.mocked(watchPlayerChanges).mockReturnValue(vi.fn());
    const scores = new Map<Address, bigint>([[ALICE, 10n], [BOB, 30n]]);
    const { result } = renderPage(scores);
    await waitFor(() => expect(result.current.alice.player?.score).toBe(10n));
    await waitFor(() => expect(result.current.bob.player?.score).toBe(30n));

    // Bob sends Alice 5 points from another browser. Event addresses come
    // lowercase from some nodes, so the match ignores case.
    scores.set(ALICE, 15n);
    scores.set(BOB, 25n);
    vi.mocked(getPlayerData).mockClear();
    latestWatch().onPlayers([BOB.toLowerCase() as Address, ALICE.toLowerCase() as Address]);

    await waitFor(() => expect(result.current.alice.player?.score).toBe(15n));
    await waitFor(() => expect(result.current.bob.player?.score).toBe(25n));
  });

  it('reads only the players an event names', async () => {
    vi.mocked(watchPlayerChanges).mockReturnValue(vi.fn());
    const { result } = renderPage(new Map([[ALICE, 10n]]));
    await waitFor(() => expect(result.current.alice.player?.score).toBe(10n));
    await waitFor(() => expect(result.current.bob.player).toBeDefined());
    vi.mocked(getPlayerData).mockClear();

    // Carol isn't on screen: nothing to read for her.
    latestWatch().onPlayers([BOB, CAROL]);

    await waitFor(() => expect(getPlayerData).toHaveBeenCalledExactlyOnceWith(BOB));
  });

  it('replaces a read in flight, and a write waiting on it gets the new one', async () => {
    vi.mocked(watchPlayerChanges).mockReturnValue(vi.fn());
    const { result } = renderPage(new Map([[ALICE, 10n]]));
    await waitFor(() => expect(result.current.alice.player?.score).toBe(10n));

    // A write's refresh is reading Alice when the event arrives. That read
    // may predate the event's block, so a new read replaces it; the refresh
    // must still wait for data (TanStack passes it the new read's result).
    let aliceReads = 0;
    let finishRefresh: ((data: PlayerData) => void) | undefined;
    vi.mocked(getPlayerData).mockImplementation(async (address) => {
      if (address !== ALICE) return playerData();
      aliceReads += 1;
      if (aliceReads === 1) {
        return new Promise<PlayerData>((resolve) => (finishRefresh = resolve));
      }
      return playerData({ score: 20n });
    });
    const refreshDone = result.current.alice.refresh();
    await waitFor(() => expect(finishRefresh).toBeDefined());

    latestWatch().onPlayers([ALICE]);
    finishRefresh?.(playerData({ score: 15n }));

    // The refresh ends only once the new read is on screen, not with the old
    // score (which would let the write's button stop pending too early).
    await expect(refreshDone).resolves.toBeUndefined();
    expect(result.current.alice.player?.score).toBe(20n);
    expect(aliceReads).toBe(2);
  });

  it('logs a watch error', () => {
    vi.mocked(watchPlayerChanges).mockReturnValue(vi.fn());
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderPage(new Map());
    const failure = new Error('filter not found');
    latestWatch().onError(failure);
    expect(log).toHaveBeenCalledExactlyOnceWith('Live updates failed', failure);
  });
});
