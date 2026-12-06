import { renderHook, waitFor } from '@testing-library/react';
import { BaseError, type Address } from 'viem';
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

  it("lets a read in flight finish, then reads again", async () => {
    vi.mocked(watchPlayerChanges).mockReturnValue(vi.fn());
    const { result } = renderPage(new Map([[ALICE, 10n]]));
    await waitFor(() => expect(result.current.alice.player?.score).toBe(10n));

    // A write's refresh is reading Alice when the event arrives. Cancelling
    // that read would let a stream of events starve it, so it finishes (the
    // write gets its answer); it may predate the event's block, so a second
    // read follows.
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
    // Several batches in a row don't restart it either.
    latestWatch().onPlayers([ALICE]);
    await Promise.resolve();
    expect(aliceReads).toBe(1);

    finishRefresh?.(playerData({ score: 15n }));
    await expect(refreshDone).resolves.toBeUndefined();
    // Ends on data read after the write, never on the old score.
    expect(result.current.alice.player?.score).not.toBe(10n);

    await waitFor(() => expect(result.current.alice.player?.score).toBe(20n));
    // Settled: no third read on the way.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(aliceReads).toBe(2);
  });

  it('ignores a batch delivered after the watcher stopped', async () => {
    vi.mocked(watchPlayerChanges).mockReturnValue(vi.fn());
    const { result, unmount } = renderPage(new Map([[ALICE, 10n]]));
    await waitFor(() => expect(result.current.alice.player?.score).toBe(10n));
    const { onPlayers, onError } = latestWatch();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    unmount();
    vi.mocked(getPlayerData).mockClear();

    onPlayers([ALICE]);
    onError(new Error('late'));

    await Promise.resolve();
    expect(getPlayerData).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('works under StrictMode: the discarded watcher is stopped and inert', async () => {
    const first = vi.fn();
    const second = vi.fn();
    vi.mocked(watchPlayerChanges).mockReturnValueOnce(first).mockReturnValueOnce(second);
    vi.mocked(getPlayerData).mockResolvedValue(playerData({ score: 10n }));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(
      () => {
        useLiveUpdates(ALICE);
        return usePlayerData(ALICE);
      },
      { wrapper, reactStrictMode: true },
    );
    await waitFor(() => expect(result.current.player?.score).toBe(10n));
    expect(watchPlayerChanges).toHaveBeenCalledTimes(2);
    expect(first).toHaveBeenCalledOnce();
    expect(second).not.toHaveBeenCalled();

    const [stale, live] = vi.mocked(watchPlayerChanges).mock.calls;
    vi.mocked(getPlayerData).mockClear();
    stale[1](new Error('old watcher'));
    stale[0]([ALICE]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(getPlayerData).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();

    live[1](new Error('down'));
    expect(log).toHaveBeenCalledExactlyOnceWith('Live updates failed', 'Error');
    live[0]([ALICE]);
    await waitFor(() => expect(getPlayerData).toHaveBeenCalledWith(ALICE));
  });

  it('logs a watch outage once, without the error details', () => {
    vi.mocked(watchPlayerChanges).mockReturnValue(vi.fn());
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderPage(new Map());
    const { onError } = latestWatch();
    const failure = new BaseError('HTTP request failed.', {
      details: 'URL: https://rpc.example/secret-key',
    });

    onError(failure);
    onError(failure);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      'Live updates failed',
      'BaseError',
      'HTTP request failed.',
    );
  });

  it('logs the next outage once events flow again', () => {
    vi.mocked(watchPlayerChanges).mockReturnValue(vi.fn());
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderPage(new Map());
    const { onPlayers, onError } = latestWatch();

    onError(new Error('down'));
    onPlayers([CAROL]);
    onError(new Error('down again'));
    expect(log).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenLastCalledWith('Live updates failed', 'Error');
  });
});
