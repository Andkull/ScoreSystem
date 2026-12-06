import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UserRejectedRequestError } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectWallet } from '../blockchain/contractFunctions';
import { UserFacingError } from '../blockchain/errors';
import { NextStep } from '../components/onboarding/NextStep';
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
    const failure = new UserFacingError('No wallet account connected');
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

  it("doesn't let a slow account restore overwrite a connect", async () => {
    let finishRestore: (accounts: string[]) => void = () => {};
    installWallet(
      () =>
        new Promise((resolve) => {
          finishRestore = resolve;
        }),
    );
    vi.mocked(connectWallet).mockResolvedValue(ACCOUNT);
    const { result } = renderHook(() => useWallet());

    await act(() => result.current.connect());
    await act(async () => {
      finishRestore([]);
    });

    expect(result.current.address).toBe(ACCOUNT);
  });

  it("doesn't report a restore failure that arrives after a connect", async () => {
    let failRestore: (error: Error) => void = () => {};
    installWallet(
      () =>
        new Promise((_, reject) => {
          failRestore = reject;
        }),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(connectWallet).mockResolvedValue(ACCOUNT);
    const { result } = renderHook(() => useWallet());

    await act(() => result.current.connect());
    await act(async () => {
      failRestore(new Error('late'));
    });

    expect(result.current.notice).toBeUndefined();
    expect(result.current.address).toBe(ACCOUNT);
  });

  it('follows account changes made in the wallet, clearing an old notice', async () => {
    installWallet(async () => {
      throw new Error('restore failed');
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useWallet());
    await waitFor(() => expect(result.current.notice).toBeDefined());
    const on = vi.mocked(window.ethereum!.on);
    const handler = on.mock.calls[0]![1] as (accounts: string[]) => void;

    act(() => handler([ACCOUNT]));
    expect(result.current.address).toBe(ACCOUNT);
    expect(result.current.notice).toBeUndefined();

    // Disconnected in the wallet.
    act(() => handler([]));
    expect(result.current.address).toBeUndefined();
  });

  it('stops listening for account changes on unmount', () => {
    const { unmount } = renderHook(() => useWallet());
    const provider = window.ethereum!;
    const handler = vi.mocked(provider.on).mock.calls[0]![1];

    unmount();

    expect(provider.removeListener).toHaveBeenCalledWith(
      'accountsChanged',
      handler,
    );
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

// The connect step and the real hook together, as App wires them: the step
// is the page's only connect button (the header has none before an account).
// Without a wallet the step is "install", a link, so connect is never asked;
// the hook's own missing-wallet notice is covered above.
function WalletStep() {
  const { connecting, notice, connect } = useWallet();
  return (
    <NextStep
      step='connect'
      connecting={connecting}
      onConnect={connect}
      walletNotice={notice}
      network={{
        chainId: undefined,
        chainUnknown: false,
        wrongChain: false,
        switching: false,
        switchNetwork: async () => {},
      }}
      registering={false}
      canRegister={false}
      onRegister={() => {}}
    />
  );
}

describe('the connect step with useWallet', () => {
  afterEach(() => {
    delete window.ethereum;
  });

  it('shows a rejected prompt calmly, never with a browser alert, and leaves the button usable', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    window.ethereum = {
      request: async () => [],
      on: vi.fn(),
      removeListener: vi.fn(),
    } as unknown as typeof window.ethereum;
    vi.mocked(connectWallet).mockRejectedValue(
      new UserRejectedRequestError(new Error('User denied')),
    );
    render(<WalletStep />);

    await userEvent.click(screen.getByRole('button', { name: 'Connect wallet' }));

    expect(await screen.findByText(/Connection cancelled/)).toHaveAttribute('role', 'status');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(alert).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Connect wallet' })).not.toHaveAttribute('aria-disabled');
  });
});
