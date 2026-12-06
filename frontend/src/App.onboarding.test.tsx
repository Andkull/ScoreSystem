import { act, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { chainConfig } from './blockchain/chainConfig';
import type { PlayerData } from './blockchain/contractFunctions';
import { useGameConfig } from './hooks/useGameConfig';
import { usePlayerData } from './hooks/usePlayerData';
import { playerData } from './test/fixtures';
import { emitChainChanged, installWallet, WALLET_ACCOUNT } from './test/wallet';

// The whole page with the real cards: #25's rule is that every step on the
// way to the first guess offers exactly one primary action, and a stubbed
// card could not break it. Only the chain reads are mocked.
vi.mock('./hooks/useGameConfig', () => ({ useGameConfig: vi.fn() }));
vi.mock('./hooks/usePlayerData', () => ({ usePlayerData: vi.fn() }));
vi.mock('./hooks/useLiveUpdates', () => ({ useLiveUpdates: vi.fn() }));

const OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const APP_HEX = `0x${chainConfig.chainId.toString(16)}`;
const APP_NAME = chainConfig.chain.name;

function setPlayer(player: PlayerData | undefined) {
  vi.mocked(usePlayerData).mockReturnValue({
    latestBlock: undefined,
    player,
    error: undefined,
    refresh: vi.fn(async () => {}),
  });
}

// The labels of everything in the primary skin, in page order.
const primaries = () =>
  [...document.querySelectorAll('.primaryButton')].map((el) => el.textContent?.trim());

describe('App onboarding: one primary action per step', () => {
  beforeEach(() => {
    vi.mocked(useGameConfig).mockReturnValue({
      config: {
        owner: OWNER,
        cooldownTime: 86_400n,
        tshirtCost: 50n,
        maxAdminGrant: 50n,
        winReward: 10n,
      },
      error: undefined,
      retrying: false,
      retry: vi.fn(async () => {}),
    });
    setPlayer(undefined);
  });

  afterEach(() => {
    delete window.ethereum;
  });

  it('no wallet extension: install one', () => {
    render(<App />);
    expect(primaries()).toEqual(['Install MetaMask (opens in a new tab)']);
  });

  it('a wallet with no account: connect', async () => {
    installWallet(APP_HEX, { accounts: [] });
    render(<App />);
    expect(primaries()).toEqual(['Connect wallet']);
    // The step's button is the only way to connect: the header has none.
    expect(within(screen.getByRole('banner')).queryByRole('button')).not.toBeInTheDocument();
  });

  it('a wallet with no account on the wrong network: still connect', async () => {
    installWallet('0x1', { accounts: [] });
    render(<App />);
    await waitFor(() => expect(screen.getByRole('banner')).toHaveTextContent('(wrong network)'));
    expect(primaries()).toEqual(['Connect wallet']);
  });

  it('a new account on the wrong network: switch', async () => {
    installWallet('0x1');
    setPlayer(playerData({ registered: false }));
    render(<App />);
    await screen.findByRole('region', { name: 'Wrong network' });
    expect(primaries()).toEqual([`Switch to ${APP_NAME}`]);
  });

  it("while the player's record loads: nothing yet", async () => {
    installWallet(APP_HEX);
    render(<App />);
    await screen.findByRole('heading', { name: 'Finding your player' });
    expect(primaries()).toEqual([]);
  });

  it('an unregistered account: register', async () => {
    installWallet(APP_HEX);
    setPlayer(playerData({ registered: false }));
    render(<App />);
    await screen.findByRole('heading', { name: 'Register to play' });
    expect(primaries()).toEqual(['Register to play']);
  });

  it('the unregistered owner: register, with the admin desk in the secondary skin', async () => {
    installWallet(APP_HEX, { accounts: [OWNER] });
    setPlayer(playerData({ registered: false }));
    render(<App />);
    await screen.findByRole('heading', { name: 'Register to play' });
    expect(primaries()).toEqual(['Register to play']);
    expect(screen.getByRole('button', { name: 'Give Points' })).toHaveClass('secondaryButton');
  });

  it('the first guess: lock in, with no dead button on the reward and no points to send', async () => {
    installWallet(APP_HEX);
    setPlayer(playerData());
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'Pick one' });
    expect(primaries()).toEqual(['Lock in guess']);
    expect(screen.getByRole('heading', { name: 'Claim a T-shirt' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^claim/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Transfer Points' })).not.toBeInTheDocument();
  });

  it('a returning player on the wrong network keeps the game, paused with a reason', async () => {
    installWallet('0x1');
    setPlayer(playerData({ score: 20n }));
    render(<App />);
    await screen.findByRole('region', { name: 'Wrong network' });

    const lockIn = screen.getByRole('button', { name: 'Lock in guess' });
    const reasonId = 'wrong-network-hint';
    expect(document.getElementById(reasonId)).toHaveTextContent('sending is paused');
    // The board doesn't claim to be ready over a paused game.
    expect(screen.getByText('Paused: wrong network')).toBeInTheDocument();
    expect(screen.queryByText('Ready to play')).not.toBeInTheDocument();
    // The notice above the board is no heading: the headline comes first.
    expect(screen.getAllByRole('heading')[0].tagName).toBe('H1');
    // The transfer form's button names the reason too.
    expect(screen.getByRole('button', { name: 'Transfer Points' }).getAttribute('aria-describedby')).toContain(reasonId);
    expect(lockIn).toBeInTheDocument();
    expect(screen.getByText(WALLET_ACCOUNT.slice(0, 6), { exact: false })).toBeInTheDocument();
  });

  it('after a switch from the notice above the game, focus moves to the board headline', async () => {
    installWallet('0x1');
    setPlayer(playerData({ score: 20n }));
    render(<App />);
    const switchButton = await screen.findByRole('button', { name: `Switch to ${APP_NAME}` });
    switchButton.focus();

    // The wallet confirms the switch: the notice goes, the game stays.
    act(() => emitChainChanged(APP_HEX));

    expect(screen.queryByRole('button', { name: /Switch to/ })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Pick one' })).toHaveFocus();
  });
});
