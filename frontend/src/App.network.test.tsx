import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { chainConfig } from './blockchain/chainConfig';
import { registerPlayer } from './blockchain/contractFunctions';
import { useGameConfig } from './hooks/useGameConfig';
import { usePlayerData } from './hooks/usePlayerData';
import { playerData } from './test/fixtures';

// The real wallet and network hooks, header, banner and body; only the chain
// reads and the contract write are mocked. The cards have their own tests.
vi.mock('./blockchain/contractFunctions', () => ({
  connectWallet: vi.fn(),
  registerPlayer: vi.fn(),
}));
vi.mock('./hooks/useGameConfig', () => ({ useGameConfig: vi.fn() }));
vi.mock('./hooks/usePlayerData', () => ({ usePlayerData: vi.fn() }));
vi.mock('./hooks/useLiveUpdates', () => ({ useLiveUpdates: vi.fn() }));
vi.mock('./components/game/GameComponent', () => ({ GameComponent: () => null }));
vi.mock('./components/transfer/TransferComponent', () => ({
  TransferComponent: () => null,
}));
vi.mock('./components/reward/RewardComponent', () => ({ RewardComponent: () => null }));
vi.mock('./components/admin/AdminComponent', () => ({ AdminComponent: () => null }));

const PLAYER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const APP_HEX = `0x${chainConfig.chainId.toString(16)}`;
const APP_NAME = chainConfig.chain.name;

function installWallet(chainHex: string, onSwitch: () => unknown = () => null) {
  window.ethereum = {
    request: vi.fn(async ({ method }: { method: string }) => {
      if (method === 'eth_accounts') return [PLAYER];
      if (method === 'eth_chainId') return chainHex;
      if (method === 'wallet_switchEthereumChain') return onSwitch();
      throw Object.assign(new Error(`unexpected ${method}`), { code: -32601 });
    }),
    on: vi.fn(),
    removeListener: vi.fn(),
  } as unknown as typeof window.ethereum;
}

function emitChainChanged(hex: string) {
  for (const [event, handler] of vi.mocked(window.ethereum!.on).mock.calls) {
    if (event === 'chainChanged') (handler as (id: string) => void)(hex);
  }
}

const registerButton = () => screen.getByRole('button', { name: /register/i });

describe('App network guard', () => {
  beforeEach(() => {
    vi.mocked(useGameConfig).mockReturnValue({
      config: {
        owner: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
        cooldownTime: 86_400n,
        tshirtCost: 50n,
        maxAdminGrant: 50n,
        winReward: 10n,
      },
      error: undefined,
      retrying: false,
      retry: vi.fn(async () => {}),
    });
    vi.mocked(usePlayerData).mockReturnValue({
      latestBlock: undefined,
      player: playerData({ registered: false }),
      error: undefined,
      refresh: vi.fn(async () => {}),
    });
  });

  afterEach(() => {
    delete window.ethereum;
  });

  it('shows the network and allows writes on the app chain', async () => {
    installWallet(APP_HEX);
    render(<App />);

    await waitFor(() => expect(registerButton()).not.toHaveAttribute('aria-disabled'));
    expect(screen.getByText(`Network: ${APP_NAME}`)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Wrong network' })).not.toBeInTheDocument();
  });

  it('on the wrong chain: banner, network named in text, writes disabled with a reason', async () => {
    installWallet('0x1');
    render(<App />);

    expect(await screen.findByRole('region', { name: 'Wrong network' })).toBeInTheDocument();
    expect(screen.getByText(/^Network:/)).toHaveTextContent('Network: Ethereum mainnet (wrong network)');
    // aria-disabled, not disabled: the button keeps keyboard focus.
    expect(registerButton()).toHaveAttribute('aria-disabled', 'true');
    const reasonId = registerButton().getAttribute('aria-describedby');
    expect(reasonId).toBeTruthy();
    expect(document.getElementById(reasonId!)).toHaveTextContent('sending is paused');

    await userEvent.click(registerButton());
    expect(registerPlayer).not.toHaveBeenCalled();
  });

  it('re-enables writes when the wallet moves to the app chain', async () => {
    installWallet('0x1');
    render(<App />);
    await screen.findByRole('region', { name: 'Wrong network' });

    act(() => emitChainChanged(APP_HEX));

    expect(screen.queryByRole('region', { name: 'Wrong network' })).not.toBeInTheDocument();
    expect(registerButton()).not.toHaveAttribute('aria-disabled');
    expect(registerButton()).not.toHaveAttribute('aria-describedby');
  });

  it('after a successful switch, focus moves from the Switch button to the network label', async () => {
    installWallet('0x1');
    render(<App />);
    const switchButton = await screen.findByRole('button', { name: `Switch to ${APP_NAME}` });
    switchButton.focus();

    // The wallet confirms the switch: the banner (and its button) goes away.
    act(() => emitChainChanged(APP_HEX));

    expect(screen.queryByRole('button', { name: /Switch to/ })).not.toBeInTheDocument();
    expect(screen.getByText(`Network: ${APP_NAME}`)).toHaveFocus();
  });

  it("doesn't move focus when the wallet switches while nothing has focus", async () => {
    installWallet('0x1');
    render(<App />);
    await screen.findByRole('region', { name: 'Wrong network' });
    // The user switched in the wallet extension while reading the page.
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.body).toHaveFocus();

    act(() => emitChainChanged(APP_HEX));

    expect(screen.queryByRole('region', { name: 'Wrong network' })).not.toBeInTheDocument();
    expect(document.body).toHaveFocus();
  });

  it("doesn't move focus when the network changes while the user is elsewhere", async () => {
    installWallet('0x1');
    render(<App />);
    await screen.findByRole('region', { name: 'Wrong network' });
    const wallet = screen.getByRole('button', { name: /Wallet|0x7099/ });
    wallet.focus();

    act(() => emitChainChanged(APP_HEX));
    expect(wallet).toHaveFocus();
  });

  it('a rejected switch keeps the page usable and says so plainly', async () => {
    installWallet('0x1', () => {
      throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
    });
    render(<App />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: `Switch to ${APP_NAME}` }));

    expect(await screen.findByText(/Network switch cancelled in your wallet/)).toBeInTheDocument();
    // Never a stuck button: it can be pressed again.
    expect(screen.getByRole('button', { name: `Switch to ${APP_NAME}` })).not.toHaveAttribute(
      'aria-disabled',
    );
    expect(screen.getByRole('button', { name: /Wallet|0x7099/ })).toBeEnabled();
  });
});
