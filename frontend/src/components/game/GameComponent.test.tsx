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
import type {
  GameResult,
  PlayerData,
} from '../../blockchain/contractFunctions';
import { playGame } from '../../blockchain/contractFunctions';
import {
  ReceiptUnavailableError,
  ResultUnreadableError,
} from '../../blockchain/txErrors';
import {
  AWAITING_WALLET,
  controlledWrite,
  expectBusy,
  expectOutcomeFocused,
  TX_HASH,
  WAITING,
} from '../../test/tx';
import { GameComponent } from './GameComponent';

vi.mock('../../blockchain/contractFunctions', () => ({
  playGame: vi.fn(),
  readGameResult: vi.fn(),
}));

const ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const ONE_DAY = 86_400n;
// Fixed "now" so countdown text is exact: 2026-01-01T12:00:00Z.
const NOW_SECONDS = 1_767_268_800n;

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
  });

  describe('cooldown', () => {
    it('shows the exact time left and blocks play', () => {
      renderGame({ player: player({ lastPlayed: NOW_SECONDS - 60n }) });
      expect(screen.getByText('Next play in 23h 59m 0s')).toBeInTheDocument();
      expect(numberButton(3)).toBeDisabled();
      expect(playButton()).toBeDisabled();
    });

    it('is ready again exactly when the cooldown ends', () => {
      renderGame({ player: player({ lastPlayed: NOW_SECONDS - ONE_DAY }) });
      expect(screen.getByText('Ready to play')).toBeInTheDocument();
      expect(numberButton(1)).toBeEnabled();
    });

    it('waits for the cooldown length before letting a returning player play', () => {
      renderGame({
        player: player({ lastPlayed: NOW_SECONDS - 2n * ONE_DAY }),
        cooldownTime: undefined,
      });
      expect(screen.getByText('24h cooldown')).toBeInTheDocument();
      expect(numberButton(1)).toBeDisabled();
    });
  });

  describe('playing', () => {
    it('locks the game while the transaction is pending', async () => {
      const tx = controlledWrite<GameResult>();
      vi.mocked(playGame).mockImplementation(tx.impl);
      const { user } = renderGame();

      await user.click(numberButton(2));
      await user.click(playButton());

      const pendingButton = screen.getByRole('button', { name: /playing/i });
      expectBusy(pendingButton);
      // Keyboard focus stays on the button while the write runs.
      expect(pendingButton).toHaveFocus();
      expect(numberButton(1)).toBeDisabled();
      expect(screen.getByRole('status')).toHaveTextContent(AWAITING_WALLET);

      tx.submit();
      expect(screen.getByRole('status')).toHaveTextContent(WAITING);
      expect(screen.getByText(TX_HASH)).toBeInTheDocument();
      expectBusy(pendingButton);

      tx.resolve(WIN);
      expect(await screen.findByText('You won! +10 points')).toBeInTheDocument();
      expect(playButton()).toHaveTextContent('Play Game');
      expect(playGame).toHaveBeenCalledOnce();
    });

    it('plays the chosen number, refreshes data and shows a win', async () => {
      vi.mocked(playGame).mockResolvedValue(WIN);
      const { onPlayed, user } = renderGame();

      await user.click(numberButton(2));
      await user.click(playButton());

      expect(await screen.findByText('You won! +10 points')).toBeInTheDocument();
      expect(screen.getByText('You guessed 2, the number was 2.')).toBeInTheDocument();
      // The result is the confirmation, announced politely.
      expect(screen.getByRole('status')).toHaveTextContent('You won! +10 points');
      expect(playGame).toHaveBeenCalledWith(ADDRESS, 2n, expect.any(Function));
      expect(onPlayed).toHaveBeenCalledOnce();
      // The guess is cleared after a confirmed play.
      expect(numberButton(2)).toHaveAttribute('aria-pressed', 'false');
      expectOutcomeFocused(screen.getByText('You won! +10 points'));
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
      expect(await screen.findByText('You won! +10 points')).toBeInTheDocument();

      await user.click(numberButton(1));
      await user.click(playButton());
      expect(screen.queryByText('You won! +10 points')).not.toBeInTheDocument();
      second.resolve({ won: false, guessedNumber: 1n, correctNumber: 2n });
      expect(await screen.findByText('Not this time')).toBeInTheDocument();
    });
  });

  describe('failures', () => {
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'warn').mockImplementation(() => {});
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
      // A user choice: logged as a warning, and nothing else is hidden.
      expect(console.warn).toHaveBeenCalledExactlyOnceWith(rejection);
      expect(console.error).not.toHaveBeenCalled();
    });

    it("says the game was played, not failed, when its result can't be read", async () => {
      const message =
        "You played, but the result couldn't be read. Check your score.";
      vi.mocked(playGame).mockRejectedValue(
        new ResultUnreadableError(TX_HASH, message),
      );
      const { onPlayed, user } = renderGame();

      await user.click(numberButton(2));
      await user.click(playButton());

      expect(await screen.findByText(message)).toBeInTheDocument();
      // Not announced as a failure, and the hash is there to look it up.
      expect(screen.getByRole('status')).toHaveTextContent(message);
      expect(screen.getByText(TX_HASH)).toBeInTheDocument();
      expect(onPlayed).toHaveBeenCalledOnce();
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

  it('says why Play Game is disabled while a play is unconfirmed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(playGame).mockImplementation(async (_from, _guess, onSubmitted) => {
      onSubmitted?.(TX_HASH);
      throw new ReceiptUnavailableError(TX_HASH, new Error('timeout'));
    });
    const { user } = renderGame();

    await user.click(numberButton(2));
    await user.click(playButton());

    expect(await screen.findByText(/couldn't confirm the transaction yet/)).toBeInTheDocument();
    expectBusy(playButton());
    // A click on the busy button sends nothing.
    await user.click(playButton());
    expect(playGame).toHaveBeenCalledOnce();
    expect(playButton()).toHaveAccessibleDescription(
      "Sending again is paused so it isn't sent twice.",
    );
  });
});
