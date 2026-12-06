import { render, screen } from '@testing-library/react';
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
    render(<BodyComponent address={OWNER} />);
    expect(screen.getByTestId('admin-panel')).toHaveTextContent('max 50');
  });

  it('matches the owner regardless of address case', () => {
    render(<BodyComponent address={OWNER.toLowerCase() as `0x${string}`} />);
    expect(screen.getByTestId('admin-panel')).toBeInTheDocument();
  });

  it('hides the admin panel from any other account', () => {
    render(<BodyComponent address={PLAYER} />);
    expect(screen.queryByTestId('admin-panel')).not.toBeInTheDocument();
  });

  it('hides the admin panel with no wallet connected', () => {
    render(<BodyComponent />);
    expect(screen.queryByTestId('admin-panel')).not.toBeInTheDocument();
  });

  it('hides the admin panel until the config has loaded', () => {
    vi.mocked(useGameConfig).mockReturnValue(configState({ config: undefined }));
    render(<BodyComponent address={OWNER} />);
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
    render(<BodyComponent address={OWNER} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong.');
    expect(screen.queryByTestId('admin-panel')).not.toBeInTheDocument();
    expect(screen.getByTestId('game-card')).toBeInTheDocument();
    expect(screen.getByTestId('transfer-card')).toBeInTheDocument();
    expect(screen.getByTestId('reward-card')).toBeInTheDocument();
    expect(screen.getByText('Your Profile')).toBeInTheDocument();
  });

  // The reveal window countdown (#18).
  it("hands the chain's latest block to the game", () => {
    vi.mocked(usePlayerData).mockReturnValue({
      latestBlock: 42n,
      player: playerData(),
      error: undefined,
      refresh: vi.fn(async () => {}),
    });
    render(<BodyComponent address={PLAYER} />);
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
    render(<BodyComponent />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Retry/ })).not.toBeInTheDocument();
  });

  it("says the local chain can't be reached, with a retry", async () => {
    const retry = vi.fn(async () => {});
    vi.mocked(useGameConfig).mockReturnValue(
      configState({ config: undefined, error: UNREACHABLE, retry }),
    );
    render(<BodyComponent address={OWNER} />);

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
    render(<BodyComponent />);
    expect(screen.getByRole('alert')).toHaveTextContent("Can't reach Sepolia");
  });

  it('falls back to generic text if the RPC URL cannot be parsed', () => {
    chain.config = { ...chain.config, rpcUrl: 'not a url' };
    vi.mocked(useGameConfig).mockReturnValue(
      configState({ config: undefined, error: UNREACHABLE }),
    );
    render(<BodyComponent />);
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
    render(<BodyComponent />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("Couldn't load the game settings");
    expect(alert).toHaveTextContent('owner() reverted');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
  });

  it('announces a retry that fails again with a fresh alert', () => {
    vi.mocked(useGameConfig).mockReturnValue(
      configState({ config: undefined, error: UNREACHABLE }),
    );
    const { rerender } = render(<BodyComponent />);
    const first = screen.getByRole('alert');

    vi.mocked(useGameConfig).mockReturnValue(
      configState({ config: undefined, error: { ...UNREACHABLE, attempt: 2 } }),
    );
    rerender(<BodyComponent />);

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
    render(<BodyComponent />);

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
    const { rerender } = render(<BodyComponent />);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    vi.mocked(useGameConfig).mockReturnValue(configState());
    rerender(<BodyComponent />);

    expect(screen.getByRole('main')).toHaveFocus();
  });

  it("doesn't steal focus on a later recovery after a retry failed again", async () => {
    const failing = configState({ config: undefined, error: UNREACHABLE });
    vi.mocked(useGameConfig).mockReturnValue(failing);
    const { rerender } = render(<BodyComponent />);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    // The retry runs, then settles with the error still there.
    vi.mocked(useGameConfig).mockReturnValue({ ...failing, retrying: true });
    rerender(<BodyComponent />);
    vi.mocked(useGameConfig).mockReturnValue({
      ...failing,
      error: { ...UNREACHABLE, attempt: 2 },
    });
    rerender(<BodyComponent />);

    // The user moves on; later the read recovers by other means.
    (document.activeElement as HTMLElement).blur();
    vi.mocked(useGameConfig).mockReturnValue(configState());
    rerender(<BodyComponent />);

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
    render(<BodyComponent address={PLAYER} />);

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
    render(<BodyComponent address={PLAYER} />);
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
    render(<BodyComponent address={PLAYER} />);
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
    render(<BodyComponent address={PLAYER} />);

    await userEvent.setup().click(registerButton());
    const success = await screen.findByText("You're registered. Pick a number to play.");
    expect(screen.queryByRole('button', { name: /regist/i })).not.toBeInTheDocument();
    expectOutcomeFocused(success);
  });

  it('re-enables the button after a rejected wallet prompt', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(registerPlayer).mockRejectedValue(userRejection());
    render(<BodyComponent address={PLAYER} />);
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
    render(<BodyComponent address={PLAYER} />);
    expect(useLiveUpdates).toHaveBeenCalledWith(PLAYER);
  });

  it('watches nothing with no wallet connected', () => {
    render(<BodyComponent />);
    expect(useLiveUpdates).toHaveBeenCalledWith(undefined);
  });
});
