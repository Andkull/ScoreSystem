import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  encodeErrorResult,
  UserRejectedRequestError,
} from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scoreSystemAbi } from '../../blockchain/abi';
import type { GameResult } from '../../blockchain/contractFunctions';
import { playGame } from '../../blockchain/contractFunctions';
import { playerData } from '../../test/fixtures';
import { GameComponent } from './GameComponent';

vi.mock('../../blockchain/contractFunctions', () => ({
  playGame: vi.fn(),
}));

const ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const ONE_DAY = 86_400n;
// Deliberately not the contract's 10, so copy that hardcodes the reward fails.
const WIN_REWARD = 7n;
// Fixed "now" so countdown text is exact: 2026-01-01T12:00:00Z.
const NOW_SECONDS = 1_767_268_800n;

const player = playerData;

function renderGame(props: Partial<Parameters<typeof GameComponent>[0]> = {}) {
  const onPlayed = vi.fn(async () => {});
  render(
    <GameComponent
      address={ADDRESS}
      player={player()}
      cooldownTime={ONE_DAY}
      winReward={WIN_REWARD}
      onPlayed={onPlayed}
      {...props}
    />,
  );
  return { onPlayed, user: userEvent.setup() };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

// The contract's cooldown revert, as viem reports it from simulateContract.
function cooldownRevert(nextPlayAt: bigint) {
  const data = encodeErrorResult({
    abi: scoreSystemAbi,
    errorName: 'CooldownActive',
    args: [nextPlayAt],
  });
  return new ContractFunctionExecutionError(
    new ContractFunctionRevertedError({
      abi: scoreSystemAbi,
      data,
      functionName: 'playGame',
    }),
    { abi: scoreSystemAbi, functionName: 'playGame', args: [1n] },
  );
}

const WIN: GameResult = { won: true, guessedNumber: 2n, correctNumber: 2n };

const numberButton = (n: number) =>
  screen.getByRole('button', { name: String(n) });
const playButton = () => screen.getByRole('button', { name: /play game/i });

describe('GameComponent', () => {
  // Only Date is faked: user-event and findBy* still need real timers.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Number(NOW_SECONDS) * 1000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('before playing', () => {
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

    it('needs a number before Play Game is enabled', async () => {
      const { user } = renderGame();
      expect(screen.getByText('Ready to play')).toBeInTheDocument();
      expect(playButton()).toBeDisabled();

      await user.click(numberButton(2));
      expect(numberButton(2)).toHaveAttribute('aria-pressed', 'true');
      expect(playButton()).toBeEnabled();
    });

    it('states the reward and cooldown read from the contract', () => {
      renderGame({ player: player({ registered: false }), cooldownTime: 2n * ONE_DAY });
      expect(
        screen.getByText('Pick a number between 1 and 3. Guess correctly and earn 7 points.'),
      ).toBeInTheDocument();
      expect(screen.getByText('48h cooldown')).toBeInTheDocument();
    });

    it('leaves numbers out of the copy until the contract config loads', () => {
      renderGame({
        player: player({ registered: false }),
        cooldownTime: undefined,
        winReward: undefined,
      });
      expect(
        screen.getByText('Pick a number between 1 and 3. Guess correctly to earn points.'),
      ).toBeInTheDocument();
      // No cooldown chip until the length is known: a bare "Cooldown" badge
      // would read as "you're on cooldown".
      expect(screen.queryByText(/cooldown/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/ready to play/i)).not.toBeInTheDocument();
    });

    it('says "point" for a reward of one', async () => {
      vi.mocked(playGame).mockResolvedValue(WIN);
      const { user } = renderGame({ winReward: 1n });
      expect(
        screen.getByText('Pick a number between 1 and 3. Guess correctly and earn 1 point.'),
      ).toBeInTheDocument();

      await user.click(numberButton(2));
      await user.click(playButton());

      expect(await screen.findByText('You won! +1 point')).toBeInTheDocument();
    });

    it('shows a cooldown that is not whole hours in full', () => {
      renderGame({ player: player({ registered: false }), cooldownTime: 5_400n });
      expect(screen.getByText('1h 30m 0s cooldown')).toBeInTheDocument();
    });

    it('never shows a zero-hour cooldown', () => {
      renderGame({ player: player({ registered: false }), cooldownTime: 0n });
      expect(screen.getByText('No cooldown')).toBeInTheDocument();
      expect(screen.queryByText('0h cooldown')).not.toBeInTheDocument();
    });
  });

  describe('cooldown', () => {
    it('counts down to the contract nextPlayAt and blocks play', () => {
      renderGame({
        player: player({
          lastPlayed: NOW_SECONDS - 60n,
          nextPlayAt: NOW_SECONDS - 60n + ONE_DAY,
        }),
      });
      expect(screen.getByText('Next play in 23h 59m 0s')).toBeInTheDocument();
      expect(numberButton(3)).toBeDisabled();
      expect(playButton()).toBeDisabled();
    });

    it('is ready again exactly when the cooldown ends', () => {
      renderGame({
        player: player({ lastPlayed: NOW_SECONDS - ONE_DAY, nextPlayAt: NOW_SECONDS }),
      });
      expect(screen.getByText('Ready to play')).toBeInTheDocument();
      expect(numberButton(1)).toBeEnabled();
    });

    it('trusts nextPlayAt, not local math on lastPlayed and cooldownTime', () => {
      // lastPlayed + cooldownTime would say "ready"; the contract says one hour.
      renderGame({
        player: player({
          lastPlayed: NOW_SECONDS - 2n * ONE_DAY,
          nextPlayAt: NOW_SECONDS + 3_600n,
        }),
      });
      expect(screen.getByText('Next play in 1h 0m 0s')).toBeInTheDocument();
      expect(numberButton(1)).toBeDisabled();
    });

    it('lets a returning player play before the config loads', () => {
      renderGame({
        player: player({ lastPlayed: NOW_SECONDS - 2n * ONE_DAY, nextPlayAt: NOW_SECONDS - ONE_DAY }),
        cooldownTime: undefined,
      });
      expect(screen.getByText('Ready to play')).toBeInTheDocument();
      expect(numberButton(1)).toBeEnabled();
    });
  });

  describe('playing', () => {
    it('locks the game while the transaction is pending', async () => {
      const tx = deferred<GameResult>();
      vi.mocked(playGame).mockReturnValue(tx.promise);
      const { user } = renderGame();

      await user.click(numberButton(2));
      await user.click(playButton());

      const pendingButton = screen.getByRole('button', { name: /playing/i });
      expect(pendingButton).toBeDisabled();
      expect(numberButton(1)).toBeDisabled();
      expect(screen.getByText('Waiting for confirmation...')).toBeInTheDocument();

      tx.resolve(WIN);
      expect(await screen.findByText('You won! +7 points')).toBeInTheDocument();
      expect(playButton()).toHaveTextContent('Play Game');
      expect(playGame).toHaveBeenCalledOnce();
    });

    it('plays the chosen number, refreshes data and shows a win', async () => {
      vi.mocked(playGame).mockResolvedValue(WIN);
      const { onPlayed, user } = renderGame();

      await user.click(numberButton(2));
      await user.click(playButton());

      expect(await screen.findByText('You won! +7 points')).toBeInTheDocument();
      expect(screen.getByText('You guessed 2, the number was 2.')).toBeInTheDocument();
      expect(playGame).toHaveBeenCalledWith(2n);
      expect(onPlayed).toHaveBeenCalledOnce();
      // The guess is cleared after a confirmed play.
      expect(numberButton(2)).toHaveAttribute('aria-pressed', 'false');
    });

    it('shows a win without a number while the reward is still loading', async () => {
      vi.mocked(playGame).mockResolvedValue(WIN);
      const { user } = renderGame({ winReward: undefined });

      await user.click(numberButton(2));
      await user.click(playButton());

      expect(await screen.findByText('You won!')).toBeInTheDocument();
      expect(screen.queryByText(/points$/)).not.toBeInTheDocument();
    });

    it('shows a loss with the correct number', async () => {
      vi.mocked(playGame).mockResolvedValue({
        won: false,
        guessedNumber: 1n,
        correctNumber: 3n,
      });
      const { user } = renderGame();

      await user.click(numberButton(1));
      await user.click(playButton());

      expect(await screen.findByText('Not this time')).toBeInTheDocument();
      expect(screen.getByText('You guessed 1, the number was 3.')).toBeInTheDocument();
    });

    it('clears the previous result when playing again', async () => {
      vi.mocked(playGame).mockResolvedValueOnce(WIN);
      const second = deferred<GameResult>();
      vi.mocked(playGame).mockReturnValueOnce(second.promise);
      const { user } = renderGame();

      await user.click(numberButton(2));
      await user.click(playButton());
      expect(await screen.findByText('You won! +7 points')).toBeInTheDocument();

      await user.click(numberButton(1));
      await user.click(playButton());
      expect(screen.queryByText('You won! +7 points')).not.toBeInTheDocument();
      second.resolve({ won: false, guessedNumber: 1n, correctNumber: 2n });
      expect(await screen.findByText('Not this time')).toBeInTheDocument();
    });
  });

  describe('failures', () => {
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    it('explains a rejected wallet prompt and leaves the game playable', async () => {
      const rejection = new UserRejectedRequestError(new Error('User denied'));
      vi.mocked(playGame).mockRejectedValue(rejection);
      const { onPlayed, user } = renderGame();

      await user.click(numberButton(3));
      await user.click(playButton());

      expect(await screen.findByText('Transaction rejected in wallet.')).toBeInTheDocument();
      // The guess is kept, so trying again is one click.
      expect(numberButton(3)).toHaveAttribute('aria-pressed', 'true');
      expect(playButton()).toBeEnabled();
      expect(playButton()).toHaveTextContent('Play Game');
      // Data is refreshed even after a failure.
      expect(onPlayed).toHaveBeenCalledOnce();
      // The failure is logged, and nothing else (e.g. React warnings) is hidden.
      expect(console.error).toHaveBeenCalledExactlyOnceWith(rejection);
    });

    it('turns a contract revert into a plain message', async () => {
      const revert = cooldownRevert(NOW_SECONDS + 3n * 3600n + 12n * 60n);
      vi.mocked(playGame).mockRejectedValue(revert);
      const { user } = renderGame();

      await user.click(numberButton(1));
      await user.click(playButton());

      expect(
        await screen.findByText('You can play again in 3h 12m.'),
      ).toBeInTheDocument();
      expect(playButton()).toBeEnabled();
      expect(console.error).toHaveBeenCalledExactlyOnceWith(revert);
    });
  });
});
