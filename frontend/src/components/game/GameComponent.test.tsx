import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UserRejectedRequestError } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import type { PlayerData } from '../../blockchain/contractFunctions';
import { playGame } from '../../blockchain/contractFunctions';
import { GameComponent } from './GameComponent';

vi.mock('../../blockchain/contractFunctions', () => ({
  playGame: vi.fn(),
}));

const ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const ONE_DAY = 86_400n;

function player(overrides: Partial<PlayerData> = {}): PlayerData {
  return {
    score: 0n,
    registered: true,
    wonTshirt: false,
    lastPlayed: 0n,
    ...overrides,
  };
}

function renderGame(props: Partial<Parameters<typeof GameComponent>[0]> = {}) {
  const onPlayed = vi.fn(async () => {});
  render(
    <GameComponent
      address={ADDRESS}
      player={player()}
      cooldownTime={ONE_DAY}
      onPlayed={onPlayed}
      {...props}
    />,
  );
  return { onPlayed };
}

const numberButton = (n: number) =>
  screen.getByRole('button', { name: String(n) });
const playButton = () => screen.getByRole('button', { name: /play game/i });

describe('GameComponent', () => {
  it('asks to connect a wallet and disables the game without one', () => {
    renderGame({ address: undefined, player: undefined });
    expect(screen.getByText('Connect your wallet to play.')).toBeInTheDocument();
    expect(numberButton(1)).toBeDisabled();
    expect(playButton()).toBeDisabled();
  });

  it('asks an unregistered player to register first', () => {
    renderGame({ player: player({ registered: false }) });
    expect(screen.getByText('Register in your profile to play.')).toBeInTheDocument();
    expect(numberButton(2)).toBeDisabled();
  });

  it('shows the countdown and blocks play during the cooldown', () => {
    const playedAMinuteAgo = BigInt(Math.floor(Date.now() / 1000) - 60);
    renderGame({ player: player({ lastPlayed: playedAMinuteAgo }) });
    expect(screen.getByText(/Next play in 23h 5\dm/)).toBeInTheDocument();
    expect(numberButton(3)).toBeDisabled();
  });

  it('needs a number before Play Game is enabled', async () => {
    renderGame();
    expect(screen.getByText('Ready to play')).toBeInTheDocument();
    expect(playButton()).toBeDisabled();

    await userEvent.click(numberButton(2));
    expect(numberButton(2)).toHaveAttribute('aria-pressed', 'true');
    expect(playButton()).toBeEnabled();
  });

  it('plays the chosen number, refreshes data and shows a win', async () => {
    vi.mocked(playGame).mockResolvedValue({
      won: true,
      guessedNumber: 2n,
      correctNumber: 2n,
    });
    const { onPlayed } = renderGame();

    await userEvent.click(numberButton(2));
    await userEvent.click(playButton());

    expect(await screen.findByText('You won! +10 points')).toBeInTheDocument();
    expect(screen.getByText('You guessed 2, the number was 2.')).toBeInTheDocument();
    expect(playGame).toHaveBeenCalledWith(2n);
    expect(onPlayed).toHaveBeenCalledOnce();
  });

  it('shows a loss with the correct number', async () => {
    vi.mocked(playGame).mockResolvedValue({
      won: false,
      guessedNumber: 1n,
      correctNumber: 3n,
    });
    renderGame();

    await userEvent.click(numberButton(1));
    await userEvent.click(playButton());

    expect(await screen.findByText('Not this time')).toBeInTheDocument();
    expect(screen.getByText('You guessed 1, the number was 3.')).toBeInTheDocument();
  });

  it('explains a rejected wallet prompt and leaves the game playable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(playGame).mockRejectedValue(
      new UserRejectedRequestError(new Error('User denied')),
    );
    renderGame();

    await userEvent.click(numberButton(3));
    await userEvent.click(playButton());

    expect(await screen.findByText('Transaction rejected in wallet')).toBeInTheDocument();
    // The guess is kept, so trying again is one click.
    expect(playButton()).toBeEnabled();
    expect(playButton()).toHaveTextContent('Play Game');
  });
});
