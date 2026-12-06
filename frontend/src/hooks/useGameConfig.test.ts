import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getGameConfig } from '../blockchain/contractFunctions';
import { createQueryWrapper } from '../test/queryWrapper';
import { useGameConfig } from './useGameConfig';

vi.mock('../blockchain/contractFunctions', () => ({
  getGameConfig: vi.fn(),
}));

describe('useGameConfig', () => {
  it('returns the config once loaded', async () => {
    const config = {
      owner: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
      cooldownTime: 86_400n,
      tshirtCost: 50n,
      maxAdminGrant: 50n,
    } as const;
    vi.mocked(getGameConfig).mockResolvedValue(config);
    const { wrapper } = createQueryWrapper();

    const { result } = renderHook(() => useGameConfig(), { wrapper });

    await waitFor(() => expect(result.current).toEqual(config));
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
    expect(result.current).toBeUndefined();
  });
});
