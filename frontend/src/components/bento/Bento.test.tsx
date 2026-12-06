import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameConfig } from '../../blockchain/contractFunctions';
import { playerData } from '../../test/fixtures';
import { Rules, Standing } from './Bento';

const NOW = 1_800_000_000;
const CONFIG: GameConfig = {
  owner: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
  cooldownTime: 86_400n,
  tshirtCost: 50n,
  maxAdminGrant: 100n,
  winReward: 10n,
};

describe('Rules', () => {
  it('states the stakes read from the contract', () => {
    render(<Rules config={CONFIG} />);
    const rules = screen.getByRole('region', { name: 'How it works' });
    expect(rules).toHaveTextContent('+10');
    expect(rules).toHaveTextContent('24h');
    expect(rules).toHaveTextContent('50');
  });

  it('leaves the figures out until the settings load', () => {
    render(<Rules />);
    expect(screen.getAllByText('—')).toHaveLength(3);
  });
});

describe('Standing', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW * 1000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function renderStanding(overrides: Parameters<typeof playerData>[0]) {
    return render(
      <Standing player={playerData(overrides)}>
        <div data-testid='reward' />
      </Standing>,
    );
  }

  it('shows points, the streak and the reward tile', () => {
    const { container } = renderStanding({
      score: 30n,
      lastPlayed: BigInt(NOW - 60),
      currentStreak: 2n,
      bestStreak: 4n,
      streakDeadline: BigInt(NOW + 1000),
    });
    const standing = screen.getByRole('region', { name: 'Your standing' });
    expect(standing).toHaveTextContent('Your points30');
    expect(standing).toHaveTextContent('Win streak2');
    expect(standing).toHaveTextContent('Best 4');
    expect(container.querySelectorAll('.streakLamp.lit')).toHaveLength(2);
    expect(screen.getByTestId('reward')).toBeInTheDocument();
  });

  it('shows a streak whose deadline passed as gone, whatever the last read said', () => {
    const { container } = renderStanding({
      currentStreak: 3n,
      bestStreak: 3n,
      streakDeadline: BigInt(NOW - 1),
      lastPlayed: BigInt(NOW - 200_000),
    });
    expect(screen.getByRole('region', { name: 'Your standing' })).toHaveTextContent('Win streak0');
    expect(container.querySelectorAll('.streakLamp.lit')).toHaveLength(0);
    expect(screen.queryByText(/to keep it/)).not.toBeInTheDocument();
  });

  it('says so when the player has never guessed', () => {
    renderStanding({});
    expect(screen.getByText('No guesses yet')).toBeInTheDocument();
  });
});
