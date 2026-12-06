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
  return call![1] as (chainId: string) => void;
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
    expect(result.current.wrongChain).toBe(false);
  });

  it('ignores a chain id that is not hex', async () => {
    installWallet('not-a-chain');
    const { result } = renderHook(() => useNetwork());
    await waitFor(() => expect(window.ethereum!.request).toHaveBeenCalled());
    expect(result.current.chainId).toBeUndefined();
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
