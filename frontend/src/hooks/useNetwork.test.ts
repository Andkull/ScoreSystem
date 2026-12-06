import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chainConfig } from '../blockchain/chainConfig';
import { useNetwork } from './useNetwork';

// Vitest builds against the Anvil defaults (vite.config.ts).
const APP_CHAIN = chainConfig.chainId;
const APP_HEX = `0x${APP_CHAIN.toString(16)}`;
const MAINNET_HEX = '0x1';

// An EIP-1193 error as a wallet throws it.
function rpcError(code: number, message: string) {
  return Object.assign(new Error(message), { code });
}

type Handler = (params: unknown) => unknown;

// A stand-in for the injected wallet, answering by method. It starts on
// `startHex`; a successful switch moves it to the requested chain.
function installWallet(startHex: string, handlers: Record<string, Handler> = {}) {
  let current = startHex;
  const request = vi.fn(async ({ method, params }: { method: string; params?: unknown }) => {
    if (method in handlers) return handlers[method]!(params);
    if (method === 'eth_chainId') return current;
    if (method === 'wallet_switchEthereumChain') {
      current = (params as [{ chainId: string }])[0].chainId;
      return null;
    }
    throw rpcError(-32601, `unexpected ${method}`);
  });
  window.ethereum = {
    request,
    on: vi.fn(),
    removeListener: vi.fn(),
  } as unknown as typeof window.ethereum;
  return {
    request,
    setCurrent(hex: string) {
      current = hex;
    },
    methods: () => request.mock.calls.map(([args]) => args.method),
  };
}

function chainChangedHandler() {
  const call = vi
    .mocked(window.ethereum!.on)
    .mock.calls.find(([event]) => event === 'chainChanged');
  return call![1] as (chainId: unknown) => void;
}

describe('useNetwork', () => {
  afterEach(() => {
    delete window.ethereum;
  });

  it('reads the wallet chain and is fine on the app chain', async () => {
    installWallet(APP_HEX);
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.chainId).toBe(APP_CHAIN));
    expect(result.current.wrongChain).toBe(false);
  });

  it('flags a different chain as wrong', async () => {
    installWallet(MAINNET_HEX);
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.chainId).toBe(1));
    expect(result.current.wrongChain).toBe(true);
  });

  it('is not wrong while the chain is unknown (no wallet)', () => {
    const { result } = renderHook(() => useNetwork());
    expect(result.current.chainId).toBeUndefined();
    expect(result.current.wrongChain).toBe(false);
    // No wallet isn't an unreadable one.
    expect(result.current.chainUnknown).toBe(false);
  });

  it('logs a failed chain read and stays unknown', async () => {
    const failure = rpcError(-32603, 'wallet broke');
    installWallet(APP_HEX, {
      eth_chainId: () => {
        throw failure;
      },
    });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useNetwork());
    await waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith('Could not read the wallet network', failure),
    );
    expect(result.current.chainId).toBeUndefined();
    // Unknown, not wrong: writes stay open (viem checks the chain on send).
    expect(result.current.wrongChain).toBe(false);
    await waitFor(() => expect(result.current.chainUnknown).toBe(true));
  });

  it('ignores a chain id that is not hex, and says the network is unknown', async () => {
    installWallet('not-a-chain');
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.chainUnknown).toBe(true));
    expect(result.current.chainId).toBeUndefined();
    expect(result.current.wrongChain).toBe(false);
    expect(consoleWarn).toHaveBeenCalled();
  });

  it('is known again once the wallet reports a readable chain', async () => {
    installWallet('not-a-chain');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.chainUnknown).toBe(true));

    act(() => chainChangedHandler()(MAINNET_HEX));
    expect(result.current.chainUnknown).toBe(false);
    expect(result.current.wrongChain).toBe(true);
  });

  it('keeps the last chain when chainChanged sends something unreadable', async () => {
    installWallet(MAINNET_HEX);
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.wrongChain).toBe(true));

    act(() => chainChangedHandler()('garbage'));
    act(() => chainChangedHandler()(undefined));

    // Still gated: an unreadable event must not open the write gate.
    expect(result.current.chainId).toBe(1);
    expect(result.current.wrongChain).toBe(true);
    expect(consoleWarn).toHaveBeenCalledWith(expect.any(String), 'garbage');
  });

  it("doesn't let an unreadable chainChanged discard a slower first read", async () => {
    let finishRead: (hex: string) => void = () => {};
    installWallet(APP_HEX, {
      eth_chainId: () =>
        new Promise((resolve) => {
          finishRead = resolve;
        }),
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useNetwork());

    act(() => chainChangedHandler()('garbage'));
    await act(async () => finishRead(MAINNET_HEX));

    expect(result.current.chainId).toBe(1);
  });

  it('follows chainChanged from the wallet', async () => {
    installWallet(APP_HEX);
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.chainId).toBe(APP_CHAIN));

    act(() => chainChangedHandler()(MAINNET_HEX));
    expect(result.current.chainId).toBe(1);
    expect(result.current.wrongChain).toBe(true);

    act(() => chainChangedHandler()(APP_HEX));
    expect(result.current.wrongChain).toBe(false);
  });

  it("doesn't let a slow first read overwrite a chainChanged", async () => {
    let finishRead: (hex: string) => void = () => {};
    installWallet(APP_HEX, {
      eth_chainId: () =>
        new Promise((resolve) => {
          finishRead = resolve;
        }),
    });
    const { result } = renderHook(() => useNetwork());

    act(() => chainChangedHandler()(APP_HEX));
    await act(async () => finishRead(MAINNET_HEX));

    expect(result.current.chainId).toBe(APP_CHAIN);
  });

  it('stops listening on unmount', () => {
    installWallet(APP_HEX);
    const { unmount } = renderHook(() => useNetwork());
    const handler = chainChangedHandler();
    unmount();
    expect(window.ethereum!.removeListener).toHaveBeenCalledWith('chainChanged', handler);
  });

  it('switches to the app chain and reads it back', async () => {
    const wallet = installWallet(MAINNET_HEX);
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.wrongChain).toBe(true));

    await act(() => result.current.switchNetwork());

    expect(wallet.request.mock.calls.map(([args]) => args)).toContainEqual({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: APP_HEX }],
    });
    expect(result.current.chainId).toBe(APP_CHAIN);
    expect(result.current.wrongChain).toBe(false);
    expect(result.current.switching).toBe(false);
    expect(result.current.notice).toBeUndefined();
  });

  it('is switching while the wallet prompt is open', async () => {
    let approve: () => void = () => {};
    const wallet = installWallet(MAINNET_HEX, {
      wallet_switchEthereumChain: () =>
        new Promise<null>((resolve) => {
          approve = () => {
            wallet.setCurrent(APP_HEX);
            resolve(null);
          };
        }),
    });
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.wrongChain).toBe(true));

    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = result.current.switchNetwork();
    });
    await waitFor(() => expect(result.current.switching).toBe(true));

    // A second press while the prompt is open sends nothing new.
    await act(() => result.current.switchNetwork());

    await act(async () => {
      approve();
      await done;
    });
    expect(result.current.switching).toBe(false);
    expect(wallet.methods().filter((m) => m === 'wallet_switchEthereumChain')).toHaveLength(1);
  });

  it('adds the chain when the wallet does not know it (4902), then switches', async () => {
    let known = false;
    const wallet = installWallet(MAINNET_HEX, {
      wallet_switchEthereumChain: () => {
        if (!known) throw rpcError(4902, 'Unrecognized chain ID');
        wallet.setCurrent(APP_HEX);
        return null;
      },
      wallet_addEthereumChain: () => {
        known = true;
        return null;
      },
    });
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.wrongChain).toBe(true));

    await act(() => result.current.switchNetwork());

    const add = wallet.request.mock.calls.find(
      ([args]) => args.method === 'wallet_addEthereumChain',
    );
    // The configured RPC URL, not viem's built-in one: the config is the
    // single source of truth.
    expect(add![0].params).toEqual([
      expect.objectContaining({
        chainId: APP_HEX,
        chainName: chainConfig.chain.name,
        rpcUrls: [chainConfig.rpcUrl],
      }),
    ]);
    expect(result.current.wrongChain).toBe(false);
    expect(result.current.notice).toBeUndefined();
  });

  it("adds the chain when MetaMask wraps the 4902 (-32603 with data.originalError)", async () => {
    let known = false;
    const wallet = installWallet(MAINNET_HEX, {
      wallet_switchEthereumChain: () => {
        if (!known) {
          throw Object.assign(rpcError(-32603, 'Unrecognized chain ID'), {
            data: { originalError: { code: 4902, message: 'Unrecognized chain ID' } },
          });
        }
        wallet.setCurrent(APP_HEX);
        return null;
      },
      wallet_addEthereumChain: () => {
        known = true;
        return null;
      },
    });
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.wrongChain).toBe(true));

    await act(() => result.current.switchNetwork());

    expect(wallet.methods()).toContain('wallet_addEthereumChain');
    expect(result.current.wrongChain).toBe(false);
    expect(result.current.notice).toBeUndefined();
  });

  it("says so when the wallet approves the switch but stays on the old chain", async () => {
    // Approves, but `current` never moves.
    installWallet(MAINNET_HEX, { wallet_switchEthereumChain: () => null });
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.wrongChain).toBe(true));

    await act(() => result.current.switchNetwork());

    expect(result.current.wrongChain).toBe(true);
    expect(result.current.switching).toBe(false);
    expect(result.current.notice).toEqual({
      tone: 'error',
      text: `Your wallet didn't switch networks. Try again, or switch to ${chainConfig.chain.name} in your wallet.`,
    });
  });

  it("says so when the chain can't be read back after switching", async () => {
    let reads = 0;
    const failure = rpcError(-32000, 'read failed');
    installWallet(MAINNET_HEX, {
      eth_chainId: () => {
        reads += 1;
        if (reads > 1) throw failure;
        return MAINNET_HEX;
      },
      wallet_switchEthereumChain: () => null,
    });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.wrongChain).toBe(true));

    await act(() => result.current.switchNetwork());

    expect(result.current.notice?.text).toMatch(/^Your wallet didn't switch networks/);
    expect(result.current.switching).toBe(false);
    expect(consoleError).toHaveBeenCalledWith(
      'Could not read the wallet network after switching',
      expect.anything(),
    );
  });

  it('stays switching until the chain has been read back', async () => {
    let reads = 0;
    let finishReadBack: (hex: string) => void = () => {};
    installWallet(MAINNET_HEX, {
      eth_chainId: () => {
        reads += 1;
        if (reads === 1) return MAINNET_HEX;
        return new Promise((resolve) => {
          finishReadBack = resolve;
        });
      },
      wallet_switchEthereumChain: () => null,
    });
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.wrongChain).toBe(true));

    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = result.current.switchNetwork();
    });
    await waitFor(() => expect(reads).toBe(2));
    expect(result.current.switching).toBe(true);

    await act(async () => {
      finishReadBack(APP_HEX);
      await done;
    });
    expect(result.current.switching).toBe(false);
    expect(result.current.chainId).toBe(APP_CHAIN);
    expect(result.current.notice).toBeUndefined();
  });

  it('lets a chainChanged heard during the switch win over the read-back', async () => {
    let reads = 0;
    let finishReadBack: (hex: string) => void = () => {};
    installWallet(MAINNET_HEX, {
      eth_chainId: () => {
        reads += 1;
        if (reads === 1) return MAINNET_HEX;
        return new Promise((resolve) => {
          finishReadBack = resolve;
        });
      },
      wallet_switchEthereumChain: () => null,
    });
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.wrongChain).toBe(true));

    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = result.current.switchNetwork();
    });
    await waitFor(() => expect(reads).toBe(2));

    // The wallet reports the app chain; the read-back, older news, says not.
    act(() => chainChangedHandler()(APP_HEX));
    await act(async () => {
      finishReadBack(MAINNET_HEX);
      await done;
    });

    expect(result.current.chainId).toBe(APP_CHAIN);
    expect(result.current.wrongChain).toBe(false);
    expect(result.current.notice).toBeUndefined();
  });

  it('treats a rejected switch (4001) calmly and stays usable', async () => {
    installWallet(MAINNET_HEX, {
      wallet_switchEthereumChain: () => {
        throw rpcError(4001, 'User rejected the request.');
      },
    });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.wrongChain).toBe(true));

    // Resolves rather than throws: the hook owns the failure.
    await act(() => result.current.switchNetwork());

    expect(result.current.switching).toBe(false);
    expect(result.current.wrongChain).toBe(true);
    expect(result.current.notice).toEqual({
      tone: 'info',
      text: `Network switch cancelled in your wallet. Switch to ${chainConfig.chain.name} to send transactions.`,
    });
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('treats a rejected add-network prompt calmly too', async () => {
    installWallet(MAINNET_HEX, {
      wallet_switchEthereumChain: () => {
        throw rpcError(4902, 'Unrecognized chain ID');
      },
      wallet_addEthereumChain: () => {
        throw rpcError(4001, 'User rejected the request.');
      },
    });
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.wrongChain).toBe(true));

    await act(() => result.current.switchNetwork());

    expect(result.current.switching).toBe(false);
    expect(result.current.notice?.tone).toBe('info');
  });

  it('points to the wallet when a request is already open (-32002)', async () => {
    installWallet(MAINNET_HEX, {
      wallet_switchEthereumChain: () => {
        throw rpcError(-32002, 'Request already pending');
      },
    });
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.wrongChain).toBe(true));

    await act(() => result.current.switchNetwork());

    expect(result.current.notice).toEqual({
      tone: 'info',
      text: 'Your wallet already has a request open. Check your wallet.',
    });
  });

  it('shows and logs any other switch failure', async () => {
    installWallet(MAINNET_HEX, {
      wallet_switchEthereumChain: () => {
        throw rpcError(-32000, 'boom');
      },
    });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.wrongChain).toBe(true));

    await act(() => result.current.switchNetwork());

    expect(result.current.switching).toBe(false);
    expect(result.current.notice?.tone).toBe('error');
    expect(result.current.notice?.text).toMatch(/^Couldn't switch networks: /);
    expect(consoleError).toHaveBeenCalledWith('Network switch failed', expect.anything());
  });

  it('clears an old notice when the chain changes in the wallet', async () => {
    installWallet(MAINNET_HEX, {
      wallet_switchEthereumChain: () => {
        throw rpcError(4001, 'User rejected the request.');
      },
    });
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(result.current.wrongChain).toBe(true));
    await act(() => result.current.switchNetwork());
    expect(result.current.notice).toBeDefined();

    act(() => chainChangedHandler()(APP_HEX));
    expect(result.current.notice).toBeUndefined();
  });
});
