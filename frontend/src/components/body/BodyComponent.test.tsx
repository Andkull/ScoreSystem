import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameConfig } from '../../blockchain/contractFunctions';
import { useGameConfig } from '../../hooks/useGameConfig';
import { usePlayerData } from '../../hooks/usePlayerData';
import { BodyComponent } from './BodyComponent';

vi.mock('../../blockchain/contractFunctions', () => ({
  registerPlayer: vi.fn(),
}));
vi.mock('../../hooks/useGameConfig', () => ({ useGameConfig: vi.fn() }));
vi.mock('../../hooks/usePlayerData', () => ({ usePlayerData: vi.fn() }));
// The cards have their own tests; here they are stand-ins so the gate and the
// layout around it can be checked.
vi.mock('../game/GameComponent', () => ({
  GameComponent: () => <div data-testid='game-card' />,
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
      player: { score: 0n, registered: true, wonTshirt: false, lastPlayed: 0n },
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
    // A failed read leaves the config undefined, same as while loading.
    vi.mocked(useGameConfig).mockReturnValue(undefined);
    render(<BodyComponent address={OWNER} />);
    expect(screen.getByTestId('game-card')).toBeInTheDocument();
    expect(screen.getByTestId('transfer-card')).toBeInTheDocument();
    expect(screen.getByTestId('reward-card')).toBeInTheDocument();
    expect(screen.getByText('Your Profile')).toBeInTheDocument();
  });
});

describe('BodyComponent chain status', () => {
  beforeEach(() => {
    vi.mocked(usePlayerData).mockReturnValue({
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
      configState({
        config: undefined,
        error: { unreachable: true, message: "Can't reach the chain." },
        retry,
      }),
    );
    render(<BodyComponent address={OWNER} />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("Can't reach the local chain");
    // Tests run against the Anvil defaults (vite.config.ts).
    expect(alert).toHaveTextContent('127.0.0.1:8545');

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('explains any other config failure, with a retry', () => {
    vi.mocked(useGameConfig).mockReturnValue(
      configState({
        config: undefined,
        error: { unreachable: false, message: 'owner() reverted' },
      }),
    );
    render(<BodyComponent />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("Couldn't load the game settings");
    expect(alert).toHaveTextContent('owner() reverted');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
  });

  it('disables the retry while it runs', () => {
    vi.mocked(useGameConfig).mockReturnValue(
      configState({
        config: undefined,
        error: { unreachable: true, message: "Can't reach the chain." },
        retrying: true,
      }),
    );
    render(<BodyComponent />);
    expect(screen.getByRole('button', { name: /Retrying/ })).toBeDisabled();
  });
});
