import { renderHook, waitFor } from '@testing-library/react';
import { BaseError } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerData } from '../blockchain/contractFunctions';
import { getPlayerData } from '../blockchain/contractFunctions';
import { createQueryWrapper } from '../test/queryWrapper';
import { useMemberLookup } from './useMemberLookup';
import { playerData } from '../test/fixtures';

// Chain reads go through TanStack Query; each test gets a fresh cache.
const wrapper = () => ({ wrapper: createQueryWrapper().wrapper });

vi.mock('../blockchain/contractFunctions', () => ({
  getPlayerData: vi.fn(),
}));

const SELF = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const MEMBER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

function player(registered: boolean): PlayerData {
  return playerData({ score: 10n, registered });
}

describe('useMemberLookup', () => {
  beforeEach(() => {
    vi.mocked(getPlayerData).mockResolvedValue(player(true));
  });

  it('has no error and no lookup for an empty field', () => {
    const { result } = renderHook(() => useMemberLookup('  ', SELF), wrapper());
    expect(result.current.error).toBeUndefined();
    expect(result.current.member).toBeUndefined();
    expect(getPlayerData).not.toHaveBeenCalled();
  });

  it('rejects text that is not an address without asking the chain', () => {
    const { result } = renderHook(() => useMemberLookup('0x123', SELF), wrapper());
    expect(result.current.error).toMatch(/valid address/);
    expect(getPlayerData).not.toHaveBeenCalled();
  });

  it("rejects the user's own address, in any letter case", () => {
    const { result } = renderHook(() =>
      useMemberLookup(SELF.toLowerCase(), SELF),
      wrapper(),
    );
    expect(result.current.error).toBe("That's your own address.");
    expect(result.current.member).toBeUndefined();
    expect(getPlayerData).not.toHaveBeenCalled();
  });

  it('returns a registered member once the chain confirms it', async () => {
    const { result } = renderHook(() => useMemberLookup(` ${MEMBER} `, SELF), wrapper());
    expect(result.current.member).toBeUndefined();

    await waitFor(() => expect(result.current.member).toBe(MEMBER));
    expect(result.current.error).toBeUndefined();
    expect(getPlayerData).toHaveBeenCalledWith(MEMBER);
  });

  it('drops a confirmed member when the field changes to invalid text', async () => {
    const { result, rerender } = renderHook(
      ({ input }) => useMemberLookup(input, SELF),
      { ...wrapper(), initialProps: { input: MEMBER } },
    );
    await waitFor(() => expect(result.current.member).toBe(MEMBER));

    rerender({ input: `${MEMBER}x` });
    expect(result.current.member).toBeUndefined();
    expect(result.current.error).toMatch(/valid address/);
  });

  it('flags an address that is not a registered member', async () => {
    vi.mocked(getPlayerData).mockResolvedValue(player(false));
    const { result } = renderHook(() => useMemberLookup(MEMBER, SELF), wrapper());

    await waitFor(() =>
      expect(result.current.error).toBe(
        "This address isn't a registered member.",
      ),
    );
    expect(result.current.member).toBeUndefined();
  });

  // Otherwise the field shows nothing and the submit button just stays disabled.
  it('says when the membership check itself fails', async () => {
    vi.mocked(getPlayerData).mockRejectedValue(new BaseError('RPC is down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useMemberLookup(MEMBER, SELF), wrapper());

    await waitFor(() =>
      expect(result.current.error).toBe(
        "Couldn't check this address: RPC is down",
      ),
    );
    expect(result.current.member).toBeUndefined();
    vi.mocked(console.error).mockRestore();
  });
});
