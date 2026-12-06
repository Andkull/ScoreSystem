import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { chainConfig } from './blockchain/chainConfig';
import { connectWallet, registerPlayer } from './blockchain/contractFunctions';
import { useGameConfig } from './hooks/useGameConfig';
import { usePlayerData } from './hooks/usePlayerData';
import { playerData } from './test/fixtures';
import { emitChainChanged, installWallet, WALLET_ACCOUNT } from './test/wallet';

// The real wallet and network hooks, header, steps and body; only the chain
// reads and the contract write are mocked. The cards have their own tests
// (and App.onboarding.test.tsx runs the page with the real ones).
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

const APP_HEX = `0x${chainConfig.chainId.toString(16)}`;
const APP_NAME = chainConfig.chain.name;

// The header's network label: the one status region outside the page body.
const networkPill = () =>
  within(screen.getByRole('banner')).getByRole('status');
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
    expect(networkPill()).toHaveTextContent(`Network: ${APP_NAME}`);
    expect(screen.queryByRole('region', { name: 'Wrong network' })).not.toBeInTheDocument();
  });

  it('on the wrong chain: the switch step is the one action, the network is named in text', async () => {
    installWallet('0x1');
    render(<App />);

    const notice = await screen.findByRole('region', { name: 'Wrong network' });
    // In the page, not the header: it is the step in hand.
    expect(screen.getByRole('main')).toContainElement(notice);
    expect(networkPill()).toHaveTextContent('Network: Ethereum mainnet (wrong network)');
    // Nothing can be sent, so nothing to send is offered: Switch is the only
    // primary action, and it says why.
    expect(screen.queryByRole('button', { name: /register/i })).not.toBeInTheDocument();
    const primaries = [...document.querySelectorAll('.primaryButton')];
    expect(primaries).toEqual([screen.getByRole('button', { name: `Switch to ${APP_NAME}` })]);
    expect(document.getElementById('wrong-network-hint')).toHaveTextContent('sending is paused');
    expect(registerPlayer).not.toHaveBeenCalled();
  });

  it('moves on to registering when the wallet moves to the app chain', async () => {
    installWallet('0x1');
    render(<App />);
    await screen.findByRole('region', { name: 'Wrong network' });

    act(() => emitChainChanged(APP_HEX));

    expect(screen.queryByRole('region', { name: 'Wrong network' })).not.toBeInTheDocument();
    expect(registerButton()).not.toHaveAttribute('aria-disabled');
    expect(registerButton()).not.toHaveAttribute('aria-describedby');
  });

  it('after a successful switch, focus moves from the Switch button to the next step', async () => {
    installWallet('0x1');
    render(<App />);
    const switchButton = await screen.findByRole('button', { name: `Switch to ${APP_NAME}` });
    switchButton.focus();

    // The wallet confirms the switch: the notice (and its button) goes away.
    act(() => emitChainChanged(APP_HEX));

    expect(screen.queryByRole('button', { name: /Switch to/ })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Register to play' })).toHaveFocus();
  });

  it('after connecting from the step, focus moves to the next step across the account change', async () => {
    installWallet(APP_HEX, { accounts: [] });
    vi.mocked(connectWallet).mockResolvedValue(WALLET_ACCOUNT);
    render(<App />);

    // userEvent focuses the button it clicks; connecting remounts the body.
    await userEvent.click(await screen.findByRole('button', { name: 'Connect wallet' }));

    expect(await screen.findByRole('heading', { name: 'Register to play' })).toHaveFocus();
  });

  it('hands focus over the same way under StrictMode, as the app runs', async () => {
    installWallet(APP_HEX, { accounts: [] });
    vi.mocked(connectWallet).mockResolvedValue(WALLET_ACCOUNT);
    render(<App />, { wrapper: StrictMode });

    await userEvent.click(await screen.findByRole('button', { name: 'Connect wallet' }));

    expect(await screen.findByRole('heading', { name: 'Register to play' })).toHaveFocus();
  });

  it('gives the hand-off up when the user presses a key while their record loads', async () => {
    installWallet(APP_HEX, { accounts: [] });
    vi.mocked(connectWallet).mockResolvedValue(WALLET_ACCOUNT);
    const loaded = vi.mocked(usePlayerData).getMockImplementation()!;
    vi.mocked(usePlayerData).mockReturnValue({
      latestBlock: undefined,
      player: undefined,
      error: undefined,
      refresh: vi.fn(async () => {}),
    });
    const { rerender } = render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Connect wallet' }));
    await screen.findByRole('heading', { name: 'Finding your player' });

    // The read is slow; the user scrolls on with the keyboard. The step that
    // lands later doesn't pull focus to itself.
    await userEvent.keyboard('{ArrowDown}');
    vi.mocked(usePlayerData).mockImplementation(loaded);
    rerender(<App />);

    expect(screen.getByRole('heading', { name: 'Register to play' })).not.toHaveFocus();
    expect(document.body).toHaveFocus();
  });

  it('asks to connect first when the wallet is on the wrong chain with no account', async () => {
    installWallet('0x1', { accounts: [] });
    render(<App />);

    expect(await screen.findByRole('button', { name: 'Connect wallet' })).toBeInTheDocument();
    await waitFor(() => expect(networkPill()).toHaveTextContent('(wrong network)'));
    expect(screen.queryByRole('region', { name: 'Wrong network' })).not.toBeInTheDocument();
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
    installWallet('0x1', {
      onSwitch: () => {
        throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
      },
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
