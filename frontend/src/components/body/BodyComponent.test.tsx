import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TransactionReceipt } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  registerPlayer,
  type GameConfig,
} from '../../blockchain/contractFunctions';
import { useGameConfig } from '../../hooks/useGameConfig';
import { useLiveUpdates } from '../../hooks/useLiveUpdates';
import { usePlayerData } from '../../hooks/usePlayerData';
import {
  AWAITING_WALLET,
  controlledWrite,
  expectBusy,
  expectOutcomeFocused,
  expectSendable,
  REJECTED,
  TX_HASH,
  userRejection,
  WAITING,
} from '../../test/tx';
import type { ComponentProps } from 'react';
import type { NetworkState } from '../../hooks/useNetwork';
import { BodyComponent } from './BodyComponent';
import { playerData } from '../../test/fixtures';

vi.mock('../../blockchain/contractFunctions', () => ({
  registerPlayer: vi.fn(),
}));
// Set per test; a getter so the module reads the current value.
const chain = vi.hoisted(() => ({
  config: { chainId: 31337, rpcUrl: 'http://127.0.0.1:8545', chain: { name: 'Anvil' } },
}));
vi.mock('../../blockchain/chainConfig', () => ({
  get chainConfig() {
    return chain.config;
  },
}));
vi.mock('../../hooks/useGameConfig', () => ({ useGameConfig: vi.fn() }));
vi.mock('../../hooks/usePlayerData', () => ({ usePlayerData: vi.fn() }));
vi.mock('../../hooks/useLiveUpdates', () => ({ useLiveUpdates: vi.fn() }));
// The cards have their own tests; here they are stand-ins so the gate and the
// layout around it can be checked.
vi.mock('../game/GameComponent', () => ({
  GameComponent: ({ latestBlock }: { latestBlock?: bigint }) => (
    <div data-testid='game-card' data-latest-block={latestBlock?.toString()} />
  ),
}));
vi.mock('../transfer/TransferComponent', () => ({
  TransferComponent: () => <div data-testid='transfer-card' />,
}));
vi.mock('../reward/RewardComponent', () => ({
  RewardComponent: () => <div data-testid='reward-card' />,
}));
vi.mock('../admin/AdminComponent', () => ({
  AdminComponent: ({ maxGrant }: { maxGrant: bigint }) => (
    <div data-testid='admin-panel'>max {maxGrant.toString()}</div>
  ),
}));

// The page body as App renders it for a wallet on the app's network; a test
// overrides what it is about.
const NETWORK: NetworkState = {
  chainId: 31337,
  chainUnknown: false,
  wrongChain: false,
  switching: false,
  switchNetwork: async () => {},
};

function Body(props: Partial<ComponentProps<typeof BodyComponent>>) {
  return (
    <BodyComponent
      walletInstalled
      network={NETWORK}
      connecting={false}
      onConnect={async () => {}}
      {...props}
    />
  );
}

const OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const PLAYER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const CONFIG: GameConfig = {
  owner: OWNER,
  cooldownTime: 86_400n,
  tshirtCost: 50n,
  winReward: 7n,
  maxAdminGrant: 50n,
};

type ConfigState = ReturnType<typeof useGameConfig>;

function configState(overrides: Partial<ConfigState> = {}): ConfigState {
  return {
    config: CONFIG,
    error: undefined,
    retrying: false,
    retry: vi.fn(async () => {}),
    ...overrides,
  };
}

describe('BodyComponent admin gate', () => {
  beforeEach(() => {
    vi.mocked(useGameConfig).mockReturnValue(configState());
    vi.mocked(usePlayerData).mockReturnValue({
      latestBlock: undefined,
      player: playerData(),
      error: undefined,
      refresh: vi.fn(async () => {}),
    });
  });

  it("shows the admin panel to the contract's owner, with its grant cap", () => {
    render(<Body address={OWNER} />);
    expect(screen.getByTestId('admin-panel')).toHaveTextContent('max 50');
  });

  it('matches the owner regardless of address case', () => {
    render(<Body address={OWNER.toLowerCase() as `0x${string}`} />);
    expect(screen.getByTestId('admin-panel')).toBeInTheDocument();
  });

  it('hides the admin panel from any other account', () => {
    render(<Body address={PLAYER} />);
    expect(screen.queryByTestId('admin-panel')).not.toBeInTheDocument();
  });

  it('hides the admin panel with no wallet connected', () => {
    render(<Body />);
    expect(screen.queryByTestId('admin-panel')).not.toBeInTheDocument();
  });

  it('hides the admin panel until the config has loaded', () => {
    vi.mocked(useGameConfig).mockReturnValue(configState({ config: undefined }));
    render(<Body address={OWNER} />);
    expect(screen.queryByTestId('admin-panel')).not.toBeInTheDocument();
  });

  it('still renders the game for everyone when the config read fails', () => {
    // The chain alert explains the failure; the cards stay on screen around it.
    vi.mocked(useGameConfig).mockReturnValue(
      configState({
        config: undefined,
        error: { unreachable: false, message: 'Something went wrong.', attempt: 1 },
      }),
    );
    render(<Body address={OWNER} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong.');
    expect(screen.queryByTestId('admin-panel')).not.toBeInTheDocument();
    expect(screen.getByTestId('game-card')).toBeInTheDocument();
    expect(screen.getByTestId('reward-card')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Your standing' })).toBeInTheDocument();
  });

  // The reveal window countdown (#18).
  it("hands the chain's latest block to the game", () => {
    vi.mocked(usePlayerData).mockReturnValue({
      latestBlock: 42n,
      player: playerData(),
      error: undefined,
      refresh: vi.fn(async () => {}),
    });
    render(<Body address={PLAYER} />);
    expect(screen.getByTestId('game-card')).toHaveAttribute('data-latest-block', '42');
  });
});

describe('BodyComponent chain status', () => {
  const UNREACHABLE = {
    unreachable: true,
    message: "Can't reach the chain.",
    attempt: 1,
  };

  beforeEach(() => {
    chain.config = {
      chainId: 31337,
      rpcUrl: 'http://127.0.0.1:8545',
      chain: { name: 'Anvil' },
    };
    vi.mocked(usePlayerData).mockReturnValue({
      latestBlock: undefined,
      player: undefined,
      error: undefined,
      refresh: vi.fn(async () => {}),
    });
  });

  it('shows nothing extra while the config loads fine', () => {
    vi.mocked(useGameConfig).mockReturnValue(configState());
    render(<Body />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Retry/ })).not.toBeInTheDocument();
  });

  it("says the local chain can't be reached, with a retry", async () => {
    const retry = vi.fn(async () => {});
    vi.mocked(useGameConfig).mockReturnValue(
      configState({ config: undefined, error: UNREACHABLE, retry }),
    );
    render(<Body address={OWNER} />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("Can't reach the local chain");
    expect(alert).toHaveTextContent(
      "Nothing answered at 127.0.0.1:8545. Start Anvil (or check it's still running), then retry.",
    );
    // The host is machine text: set in the mono face, like addresses.
    expect(screen.getByText('127.0.0.1:8545').tagName).toBe('CODE');

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('names a testnet that cannot be reached', () => {
    chain.config = {
      chainId: 11155111,
      rpcUrl: 'https://rpc.example.org',
      chain: { name: 'Sepolia' },
    };
    vi.mocked(useGameConfig).mockReturnValue(
      configState({ config: undefined, error: UNREACHABLE }),
    );
    render(<Body />);
    expect(screen.getByRole('alert')).toHaveTextContent("Can't reach Sepolia");
  });

  it('falls back to generic text if the RPC URL cannot be parsed', () => {
    chain.config = { ...chain.config, rpcUrl: 'not a url' };
    vi.mocked(useGameConfig).mockReturnValue(
      configState({ config: undefined, error: UNREACHABLE }),
    );
    render(<Body />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("Can't reach the local chain");
    expect(alert).toHaveTextContent('Start Anvil');
  });

  it('explains any other config failure, with a retry', () => {
    vi.mocked(useGameConfig).mockReturnValue(
      configState({
        config: undefined,
        error: { unreachable: false, message: 'owner() reverted', attempt: 1 },
      }),
    );
    render(<Body />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("Couldn't load the game settings");
    expect(alert).toHaveTextContent('owner() reverted');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
  });

  it('announces a retry that fails again with a fresh alert', () => {
    vi.mocked(useGameConfig).mockReturnValue(
      configState({ config: undefined, error: UNREACHABLE }),
    );
    const { rerender } = render(<Body />);
    const first = screen.getByRole('alert');

    vi.mocked(useGameConfig).mockReturnValue(
      configState({ config: undefined, error: { ...UNREACHABLE, attempt: 2 } }),
    );
    rerender(<Body />);

    const second = screen.getByRole('alert');
    // A new node is what makes screen readers announce it again.
    expect(second).not.toBe(first);
    expect(second).toHaveTextContent("Can't reach the local chain");
  });

  it('keeps the retry focusable but inert while it runs', async () => {
    const retry = vi.fn(async () => {});
    vi.mocked(useGameConfig).mockReturnValue(
      configState({ config: undefined, error: UNREACHABLE, retrying: true, retry }),
    );
    render(<Body />);

    const button = screen.getByRole('button', { name: /Retrying/ });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(retry).not.toHaveBeenCalled();
    expect(button).toHaveFocus();
  });

  it('moves focus to the page once a retry succeeds', async () => {
    vi.mocked(useGameConfig).mockReturnValue(
      configState({ config: undefined, error: UNREACHABLE }),
    );
    const { rerender } = render(<Body />);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    vi.mocked(useGameConfig).mockReturnValue(configState());
    rerender(<Body />);

    expect(screen.getByRole('main')).toHaveFocus();
  });

  it("doesn't steal focus on a later recovery after a retry failed again", async () => {
    const failing = configState({ config: undefined, error: UNREACHABLE });
    vi.mocked(useGameConfig).mockReturnValue(failing);
    const { rerender } = render(<Body />);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    // The retry runs, then settles with the error still there.
    vi.mocked(useGameConfig).mockReturnValue({ ...failing, retrying: true });
    rerender(<Body />);
    vi.mocked(useGameConfig).mockReturnValue({
      ...failing,
      error: { ...UNREACHABLE, attempt: 2 },
    });
    rerender(<Body />);

    // The user moves on; later the read recovers by other means.
    (document.activeElement as HTMLElement).blur();
    vi.mocked(useGameConfig).mockReturnValue(configState());
    rerender(<Body />);

    expect(screen.getByRole('main')).not.toHaveFocus();
  });

  it('offers a retry for a failed player read on its own', async () => {
    const refresh = vi.fn(async () => {});
    vi.mocked(useGameConfig).mockReturnValue(configState());
    vi.mocked(usePlayerData).mockReturnValue({
      latestBlock: undefined,
      player: undefined,
      error: 'Something went wrong.',
      refresh,
    });
    render(<Body address={PLAYER} />);

    expect(screen.getByText(/Could not load player data/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('shows one retry, the page-level one, when the config failed too', () => {
    vi.mocked(useGameConfig).mockReturnValue(
      configState({ config: undefined, error: UNREACHABLE }),
    );
    vi.mocked(usePlayerData).mockReturnValue({
      latestBlock: undefined,
      player: undefined,
      error: "Can't reach the chain.",
      refresh: vi.fn(async () => {}),
    });
    render(<Body address={PLAYER} />);
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
  });
});

describe('BodyComponent registration', () => {
  beforeEach(() => {
    vi.mocked(useGameConfig).mockReturnValue(configState());
    vi.mocked(usePlayerData).mockReturnValue({
      latestBlock: undefined,
      player: playerData({ score: 0n, registered: false, wonTshirt: false, lastPlayed: 0n }),
      error: undefined,
      refresh: vi.fn(async () => {}),
    });
  });

  const registerButton = () => screen.getByRole('button', { name: /regist/i });

  it('goes awaiting wallet → pending with hash → confirmed', async () => {
    const write = controlledWrite<TransactionReceipt>();
    vi.mocked(registerPlayer).mockImplementation(write.impl);
    render(<Body address={PLAYER} />);
    const user = userEvent.setup();

    await user.click(registerButton());
    expect(screen.getByRole('status')).toHaveTextContent(AWAITING_WALLET);
    expectBusy(registerButton());
    expect(registerButton()).toHaveTextContent('Registering...');

    write.submit();
    expect(screen.getByRole('status')).toHaveTextContent(WAITING);
    expect(screen.getByText(TX_HASH)).toBeInTheDocument();

    write.resolve({} as TransactionReceipt);
    expect(
      await screen.findByText("You're registered. Pick a number to play."),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent("You're registered. Pick a number to play.");
  });

  it('moves focus to the outcome once registered, as the button goes away', async () => {
    const registered = playerData({ score: 0n, registered: true, wonTshirt: false, lastPlayed: 0n });
    // The refresh after registering shows the player as registered.
    const refresh = vi.fn(async () => {
      vi.mocked(usePlayerData).mockReturnValue({
        latestBlock: undefined,
        player: registered,
        error: undefined,
        refresh,
      });
    });
    vi.mocked(usePlayerData).mockReturnValue({
      latestBlock: undefined,
      player: { ...registered, registered: false },
      error: undefined,
      refresh,
    });
    vi.mocked(registerPlayer).mockResolvedValue({} as TransactionReceipt);
    render(<Body address={PLAYER} />);

    await userEvent.setup().click(registerButton());
    const success = await screen.findByText("You're registered. Pick a number to play.");
    expect(screen.queryByRole('button', { name: /regist/i })).not.toBeInTheDocument();
    expectOutcomeFocused(success);
  });

  it('re-enables the button after a rejected wallet prompt', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(registerPlayer).mockRejectedValue(userRejection());
    render(<Body address={PLAYER} />);
    const user = userEvent.setup();

    await user.click(registerButton());

    expect(await screen.findByText(REJECTED)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(REJECTED);
    expectSendable(registerButton());
    expect(registerButton()).toHaveTextContent('Register to play');
  });
});

describe('BodyComponent live updates', () => {
  beforeEach(() => {
    vi.mocked(useGameConfig).mockReturnValue(configState());
    vi.mocked(usePlayerData).mockReturnValue({
      latestBlock: undefined,
      player: playerData(),
      error: undefined,
      refresh: vi.fn(async () => {}),
    });
  });

  it('watches for changes made by others while an account is connected', () => {
    render(<Body address={PLAYER} />);
    expect(useLiveUpdates).toHaveBeenCalledWith(PLAYER);
  });

  it('watches nothing with no wallet connected', () => {
    render(<Body />);
    expect(useLiveUpdates).toHaveBeenCalledWith(undefined);
  });
});

describe('BodyComponent game-first layout', () => {
  const WRONG: NetworkState = { ...NETWORK, chainId: 1, wrongChain: true };

  function playerState(player: ReturnType<typeof playerData> | undefined, error?: string) {
    vi.mocked(usePlayerData).mockReturnValue({
      latestBlock: undefined,
      player,
      error,
      refresh: vi.fn(async () => {}),
    });
  }

  beforeEach(() => {
    vi.mocked(useGameConfig).mockReturnValue(configState());
    playerState(undefined);
  });

  const stepHeading = () => screen.getByRole('heading', { level: 2, name: /wallet|network|player|register/i });
  const currentStep = () => screen.getByRole('listitem', { current: 'step' });

  it('without a wallet extension: the one action is to install one', () => {
    render(<Body walletInstalled={false} />);
    expect(stepHeading()).toHaveTextContent('Get a wallet');
    expect(screen.getByRole('link', { name: /Install MetaMask/ })).toHaveAttribute('rel', 'noopener noreferrer');
    expect(currentStep()).toHaveTextContent('Wallet');
    expect(screen.queryByTestId('game-card')).not.toBeInTheDocument();
  });

  it('with a wallet and no account: the one action is to connect', async () => {
    const onConnect = vi.fn(async () => {});
    render(<Body onConnect={onConnect} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Play today' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Connect wallet' }));
    expect(onConnect).toHaveBeenCalledOnce();
  });

  it('keeps the connect button focusable but inert while the wallet prompt is open', async () => {
    const onConnect = vi.fn(async () => {});
    render(<Body onConnect={onConnect} connecting />);
    const button = screen.getByRole('button', { name: 'Connecting...' });
    expectBusy(button);
    await userEvent.click(button);
    expect(onConnect).not.toHaveBeenCalled();
  });

  it('shows what the last connect attempt said by the connect button', () => {
    render(<Body walletNotice={{ tone: 'info', text: 'Connection request cancelled.' }} />);
    expect(screen.getByText('Connection request cancelled.')).toHaveAttribute('role', 'status');
  });

  it('a new account on the wrong network: the one action is to switch', () => {
    playerState(playerData({ registered: false }));
    render(<Body address={PLAYER} network={WRONG} />);
    expect(screen.getByRole('region', { name: 'Wrong network' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to Anvil' })).toHaveClass('primaryButton');
    expect(currentStep()).toHaveTextContent('Network');
    expect(screen.queryByRole('button', { name: /regist/i })).not.toBeInTheDocument();
  });

  it("offers nothing while the player's record is read, so Register can't flash", () => {
    render(<Body address={PLAYER} />);
    expect(stepHeading()).toHaveTextContent('Finding your player');
    expect(document.querySelector('.primaryButton')).not.toBeInTheDocument();
  });

  it('an unregistered account: the one action is to register, the stakes under it', () => {
    playerState(playerData({ registered: false }));
    render(<Body address={PLAYER} />);
    expect(screen.getByRole('button', { name: 'Register to play' })).toBeInTheDocument();
    expect(currentStep()).toHaveTextContent('Register');
    const rules = screen.getByRole('region', { name: 'How it works' });
    expect(rules).toHaveTextContent('+7');
    expect(screen.queryByTestId('reward-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('transfer-card')).not.toBeInTheDocument();
  });

  it('a registered player gets the game, their standing and the reward', () => {
    playerState(playerData({ score: 20n }));
    render(<Body address={PLAYER} />);
    expect(screen.getByTestId('game-card')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Your standing' })).toHaveTextContent('Your points20');
    expect(screen.getByTestId('reward-card')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'How it works' })).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Steps to your first guess' })).not.toBeInTheDocument();
  });

  it('keeps the game in view for a registered player on the wrong network, with the notice above it', () => {
    playerState(playerData());
    render(<Body address={PLAYER} network={WRONG} />);
    expect(screen.getByTestId('game-card')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to Anvil' })).toBeInTheDocument();
  });

  it('keeps the game when a background read of a registered player fails', () => {
    playerState(playerData());
    const { rerender } = render(<Body address={PLAYER} />);
    playerState(undefined, 'The chain did not answer.');
    rerender(<Body address={PLAYER} />);
    expect(screen.getByTestId('game-card')).toBeInTheDocument();
    expect(screen.getByText(/Could not load player data/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('offers sending points with the first points, and keeps it after they are gone', () => {
    playerState(playerData({ score: 0n }));
    const { rerender } = render(<Body address={PLAYER} />);
    expect(screen.queryByTestId('transfer-card')).not.toBeInTheDocument();

    playerState(playerData({ score: 10n }));
    rerender(<Body address={PLAYER} />);
    expect(screen.getByTestId('transfer-card')).toBeInTheDocument();

    playerState(playerData({ score: 0n }));
    rerender(<Body address={PLAYER} />);
    expect(screen.getByTestId('transfer-card')).toBeInTheDocument();
  });

  it('keeps the admin desk mounted for the owner through every step change', () => {
    playerState(playerData({ registered: false }));
    const { rerender } = render(<Body address={OWNER} />);
    const desk = screen.getByTestId('admin-panel');

    // A wrong network, then a failed read: the same element stays, so a
    // half-typed grant in it does too.
    rerender(<Body address={OWNER} network={WRONG} />);
    expect(screen.getByRole('button', { name: 'Switch to Anvil' })).toBeInTheDocument();
    expect(screen.getByTestId('admin-panel')).toBe(desk);

    playerState(undefined, 'The chain did not answer.');
    rerender(<Body address={OWNER} />);
    expect(screen.getByTestId('admin-panel')).toBe(desk);

    playerState(playerData());
    rerender(<Body address={OWNER} />);
    expect(screen.getByTestId('game-card')).toBeInTheDocument();
    expect(screen.getByTestId('admin-panel')).toBe(desk);
  });

  it("says the record didn't load instead of still reading it, with the retry under the board", () => {
    playerState(undefined, 'The chain did not answer.');
    render(<Body address={PLAYER} />);
    expect(screen.getByRole('heading', { level: 2, name: "Couldn't read your record" })).toBeInTheDocument();
    expect(screen.queryByText(/Reading your record/)).not.toBeInTheDocument();
    expect(screen.getByText(/Could not load player data/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it("puts no heading before the board's headline: notices above it are titled in plain text", () => {
    vi.mocked(useGameConfig).mockReturnValue(
      configState({
        config: undefined,
        error: { unreachable: true, message: 'fetch failed', attempt: 1 },
      }),
    );
    render(<Body address={PLAYER} />);
    expect(screen.getByRole('region', { name: "Can't reach the local chain" })).toBeInTheDocument();
    expect(screen.getAllByRole('heading')[0].tagName).toBe('H1');
  });

  it('titles the wrong-network notice above the game in plain text too', () => {
    playerState(playerData());
    render(<Body address={PLAYER} network={WRONG} />);
    const notice = screen.getByRole('region', { name: 'Wrong network' });
    expect(within(notice).queryByRole('heading')).not.toBeInTheDocument();
  });

  it('keeps the register outcome the same element as the steps give way to the game', async () => {
    const registered = playerData();
    const refresh = vi.fn(async () => {
      vi.mocked(usePlayerData).mockReturnValue({ latestBlock: undefined, player: registered, error: undefined, refresh });
    });
    vi.mocked(usePlayerData).mockReturnValue({
      latestBlock: undefined,
      player: { ...registered, registered: false },
      error: undefined,
      refresh,
    });
    vi.mocked(registerPlayer).mockResolvedValue({} as TransactionReceipt);
    render(<Body address={PLAYER} />);
    const status = document.querySelector('.txStatus');

    await userEvent.click(screen.getByRole('button', { name: 'Register to play' }));
    await screen.findByText("You're registered. Pick a number to play.");
    expect(screen.getByTestId('game-card')).toBeInTheDocument();
    expect(document.querySelector('.txStatus')).toBe(status);
  });

  it('clears the register outcome once the player has started a game', async () => {
    const registered = playerData();
    const refresh = vi.fn(async () => {
      vi.mocked(usePlayerData).mockReturnValue({ latestBlock: undefined, player: registered, error: undefined, refresh });
    });
    vi.mocked(usePlayerData).mockReturnValue({
      latestBlock: undefined,
      player: { ...registered, registered: false },
      error: undefined,
      refresh,
    });
    vi.mocked(registerPlayer).mockResolvedValue({} as TransactionReceipt);
    const { rerender } = render(<Body address={PLAYER} />);

    await userEvent.click(screen.getByRole('button', { name: 'Register to play' }));
    await screen.findByText("You're registered. Pick a number to play.");

    // A guess is committed: the chain now holds a commit for the player.
    vi.mocked(usePlayerData).mockReturnValue({
      latestBlock: undefined,
      player: { ...registered, commitHash: `0x${'ab'.repeat(32)}` },
      error: undefined,
      refresh,
    });
    rerender(<Body address={PLAYER} />);

    expect(screen.queryByText("You're registered. Pick a number to play.")).not.toBeInTheDocument();
  });
});
