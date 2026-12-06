import { act, renderHook, waitFor } from '@testing-library/react';
import { UserRejectedRequestError } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectWallet } from '../blockchain/contractFunctions';
import { useWallet } from './useWallet';

vi.mock('../blockchain/contractFunctions', () => ({ connectWallet: vi.fn() }));

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

// A stand-in for the injected wallet: only what useWallet calls.
function installWallet(request: () => Promise<unknown>) {
  window.ethereum = {
    request,
    on: vi.fn(),
    removeListener: vi.fn(),
  } as unknown as typeof window.ethereum;
}

describe('useWallet', () => {
  beforeEach(() => {
    installWallet(async () => []);
  });

  afterEach(() => {
    delete window.ethereum;
    vi.restoreAllMocks();
  });

  it('restores an account the wallet already authorised', async () => {
    installWallet(async () => [ACCOUNT]);
    const { result } = renderHook(() => useWallet());
    await waitFor(() => expect(result.current.address).toBe(ACCOUNT));
    expect(result.current.notice).toBeUndefined();
  });

  it('tells the user when the account restore fails, and logs why', async () => {
    const failure = new Error('wallet locked up');
    installWallet(async () => {
      throw failure;
    });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { result } = renderHook(() => useWallet());

    await waitFor(() =>
      expect(result.current.notice).toEqual({
        tone: 'error',
        text: "Couldn't check your wallet for a connected account. Try connecting again.",
      }),
    );
    expect(consoleError).toHaveBeenCalledWith(
      'Could not restore the wallet account',
      failure,
    );
  });

  it('connects, and is not connecting afterwards', async () => {
    vi.mocked(connectWallet).mockResolvedValue(ACCOUNT);
    const { result } = renderHook(() => useWallet());

    await act(() => result.current.connect());

    expect(result.current.address).toBe(ACCOUNT);
    expect(result.current.connecting).toBe(false);
    expect(result.current.notice).toBeUndefined();
  });

  it('is connecting while the wallet prompt is open', async () => {
    let resolve: (account: typeof ACCOUNT) => void = () => {};
    vi.mocked(connectWallet).mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    const { result } = renderHook(() => useWallet());

    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = result.current.connect();
    });
    expect(result.current.connecting).toBe(true);

    await act(async () => {
      resolve(ACCOUNT);
      await done;
    });
    expect(result.current.connecting).toBe(false);
  });

  it('reads a rejected prompt as a calm notice and does not log it', async () => {
    vi.mocked(connectWallet).mockRejectedValue(
      new UserRejectedRequestError(new Error('User denied')),
    );
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useWallet());

    // Resolves rather than throws: the hook owns the failure.
    await act(() => result.current.connect());

    expect(result.current.notice?.tone).toBe('info');
    expect(result.current.connecting).toBe(false);
    expect(result.current.address).toBeUndefined();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('shows and logs any other connect failure', async () => {
    const failure = new Error('No wallet account connected');
    vi.mocked(connectWallet).mockRejectedValue(failure);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useWallet());

    await act(() => result.current.connect());

    expect(result.current.notice).toEqual({
      tone: 'error',
      text: "Couldn't connect your wallet: No wallet account connected",
    });
    expect(result.current.connecting).toBe(false);
    expect(consoleError).toHaveBeenCalledWith('Wallet connect failed', failure);
  });

  it('clears the previous notice when the user tries again', async () => {
    vi.mocked(connectWallet)
      .mockRejectedValueOnce(new UserRejectedRequestError(new Error('User denied')))
      .mockResolvedValueOnce(ACCOUNT);
    const { result } = renderHook(() => useWallet());

    await act(() => result.current.connect());
    expect(result.current.notice).toBeDefined();

    await act(() => result.current.connect());
    expect(result.current.notice).toBeUndefined();
    expect(result.current.address).toBe(ACCOUNT);
  });

  it('explains a missing wallet instead of trying to connect', async () => {
    delete window.ethereum;
    const { result } = renderHook(() => useWallet());

    await act(() => result.current.connect());

    expect(result.current.notice).toEqual({
      tone: 'info',
      text: 'No wallet extension found. Install MetaMask, then try again.',
    });
    expect(connectWallet).not.toHaveBeenCalled();
  });
});
