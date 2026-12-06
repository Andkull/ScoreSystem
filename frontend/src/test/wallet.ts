import { vi } from 'vitest';

type WalletOptions = {
  // What eth_accounts answers: the accounts already authorised.
  accounts?: string[];
  // Runs for wallet_switchEthereumChain; throw to reject the switch.
  onSwitch?: () => unknown;
};

export const WALLET_ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

// A fake injected wallet for tests that run the real useWallet and
// useNetwork. Delete window.ethereum in afterEach.
export function installWallet(chainHex: string, options: WalletOptions = {}) {
  const { accounts = [WALLET_ACCOUNT], onSwitch = () => null } = options;
  window.ethereum = {
    request: vi.fn(async ({ method }: { method: string }) => {
      if (method === 'eth_accounts') return accounts;
      if (method === 'eth_chainId') return chainHex;
      if (method === 'wallet_switchEthereumChain') return onSwitch();
      throw Object.assign(new Error(`unexpected ${method}`), { code: -32601 });
    }),
    on: vi.fn(),
    removeListener: vi.fn(),
  } as unknown as typeof window.ethereum;
}

// The wallet reports a new network, as after a switch.
export function emitChainChanged(hex: string) {
  for (const [event, handler] of vi.mocked(window.ethereum!.on).mock.calls) {
    if (event === 'chainChanged') (handler as (id: string) => void)(hex);
  }
}
