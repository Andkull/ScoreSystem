import { act, renderHook, waitFor } from '@testing-library/react';
import type { Address } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import type { PlayerData } from '../blockchain/contractFunctions';
import { getPlayerData } from '../blockchain/contractFunctions';
import { createQueryWrapper } from '../test/queryWrapper';
import { usePlayerData } from './usePlayerData';

vi.mock('../blockchain/contractFunctions', () => ({
  getPlayerData: vi.fn(),
}));

const ALICE: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const BOB: Address = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

function player(score: bigint): PlayerData {
  return { score, registered: true, wonTshirt: false, lastPlayed: 0n };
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
    const failure = new Error('Could not reach the node');
    vi.mocked(getPlayerData).mockRejectedValue(failure);
    const { wrapper } = createQueryWrapper();
    const { result } = renderHook(() => usePlayerData(ALICE), { wrapper });

    await waitFor(() =>
      expect(result.current.error).toBe('Could not reach the node'),
    );
    expect(result.current.player).toBeUndefined();
    expect(console.error).toHaveBeenCalledExactlyOnceWith(failure);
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
    const scores = { [ALICE]: 50n, [BOB]: 0n };
    vi.mocked(getPlayerData).mockImplementation(async (address) =>
      player(scores[address as keyof typeof scores]),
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
});
