import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  encodeErrorResult,
  UserRejectedRequestError,
  zeroHash,
  type Hex,
  type TransactionReceipt,
} from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scoreSystemAbi } from '../../blockchain/abi';
import {
  appSecretScope,
  commitHashOf,
  forgetCommitSecret,
  saveCommitSecret,
  secretsStorageKey,
} from '../../blockchain/commitSecrets';
import type { GameResult, PlayerData } from '../../blockchain/contractFunctions';
import {
  commitGuess,
  findTransactionReceipt,
  readGameResult,
  revealGuess,
} from '../../blockchain/contractFunctions';
import { UserFacingError } from '../../blockchain/errors';
import {
  ReceiptUnavailableError,
  ResultUnreadableError,
} from '../../blockchain/txErrors';
import { playerData } from '../../test/fixtures';
import {
  AWAITING_WALLET,
  controlledWrite,
  expectBusy,
  expectOutcomeFocused,
  expectSendable,
  TX_HASH,
  WAITING,
} from '../../test/tx';
import { WriteGateContext } from '../../hooks/writeGate';
import { GameComponent } from './GameComponent';

vi.mock('../../blockchain/contractFunctions', () => ({
  commitGuess: vi.fn(),
  revealGuess: vi.fn(),
  readGameResult: vi.fn(),
  findTransactionReceipt: vi.fn(),
}));

// The chain the app runs on, set per test (Anvil by default, as in Vitest).
const chain = vi.hoisted(() => ({ id: 31337 }));
vi.mock('../../blockchain/chainConfig', () => ({
  get chainConfig() {
    return {
      chainId: chain.id,
      contractAddress: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
    };
  },
}));
const SEPOLIA = 11155111;

const ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const ONE_DAY = 86_400n;
// Deliberately not the contract's 10, so copy that hardcodes the reward fails.
const WIN_REWARD = 7n;
// Fixed "now" so countdown text is exact: 2026-01-01T12:00:00Z.
const NOW_SECONDS = 1_767_268_800n;

const SALT: Hex = `0x${'5a'.repeat(32)}`;
const COMMIT_BLOCK = 100n;
const DEADLINE = COMMIT_BLOCK + 256n;

const player = playerData;

type Props = Parameters<typeof GameComponent>[0];

// Stores the secret of a commit of `guess` the way commitGuess does, and
// returns its hash.
function seedSecret(guess = 2n): Hex {
  const hash = commitHashOf(guess, SALT, ADDRESS);
  saveCommitSecret(appSecretScope(ADDRESS), hash, { guess, salt: SALT });
  return hash;
}

// A player whose commit of `hash` is on chain, made one minute ago (so the
// cooldown it started is running).
function committedPlayer(hash: Hex, overrides: Partial<PlayerData> = {}): PlayerData {
  return player({
    commitHash: hash,
    commitBlock: COMMIT_BLOCK,
    revealDeadlineBlock: DEADLINE,
    lastPlayed: NOW_SECONDS - 60n,
    nextPlayAt: NOW_SECONDS - 60n + ONE_DAY,
    ...overrides,
  });
}

// A player whose cooldown is over.
const cooldownOver = { lastPlayed: NOW_SECONDS - 2n * ONE_DAY, nextPlayAt: NOW_SECONDS - ONE_DAY };

function renderGame(props: Partial<Props> = {}) {
  let current: Props = {
    address: ADDRESS,
    player: player(),
    cooldownTime: ONE_DAY,
    winReward: WIN_REWARD,
    onPlayed: vi.fn(async () => {}),
    ...props,
  };
  let view = render(<GameComponent {...current} />);
  return {
    onPlayed: current.onPlayed,
    user: userEvent.setup(),
    // A new element each time: rerendering the same element skips the render.
    rerender(next: Partial<Props>) {
      current = { ...current, ...next };
      view.rerender(<GameComponent {...current} />);
    },
    // A new card, as after switching accounts away and back: it reads the
    // stored secrets again (the write store keeps the outcome).
    remount() {
      view.unmount();
      view = render(<GameComponent {...current} />);
    },
  };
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
      functionName: 'commit',
    }),
    { abi: scoreSystemAbi, functionName: 'commit', args: [zeroHash] },
  );
}

const WIN: GameResult = { won: true, guessedNumber: 2n, correctNumber: 2n };
const LOSS: GameResult = { won: false, guessedNumber: 2n, correctNumber: 3n };

const LOCKED_IN = 'Your guess is locked in. Reveal it to see if you won.';
const DESCRIPTION =
  'Pick 1–3 and lock it in, then reveal it to see if you won. Locking in first keeps your guess secret until the number is drawn, so playing takes two wallet confirmations.';
const SAVED_HERE = 'Reveal it from this browser; your guess is only saved here.';
// Anvil, or the time left unknown: no count.
const NO_COUNT_HINT = (guess: number) =>
  `Guess: ${guess}. Reveal it from this browser before the reveal time runs out; your guess is only saved here.`;
const OTHER_DEVICE =
  "This guess was locked in from another browser or device, or this site's data was cleared since. Reveal it from the browser you used to lock it in. If you can't, it counts as a loss once the reveal time runs out.";
const STORAGE_BLOCKED =
  "Your browser isn't letting this site read its saved data, so your guess can't be revealed from here yet. Allow site data for this page and reload; your guess can still be revealed until the reveal time runs out.";
const WINDOW_PASSED = "You didn't reveal this guess in time, so it counts as a loss.";
const REPLACES = 'Locking in a new guess replaces the earlier one, which then counts as a loss.';

// The write's status area (the card has a second one for the commit's state).
const txRegion = () =>
  within(document.querySelector('.txStatus') as HTMLElement).getByRole('status');
// The card's own status area: why the commit on chain can't be revealed.
const commitRegion = () =>
  screen.getAllByRole('status').find((el) => !el.closest('.txStatus'))!;

// The still tile row (decoration, so not in the accessibility tree).
const stillTiles = () =>
  [...document.querySelectorAll('.idleTiles span')].map((tile) => tile.textContent);
const litTiles = () =>
  [...document.querySelectorAll('.idleTiles span.lit')].map((tile) => tile.textContent);

// One tile of the still row, by its number.
const tile = (n: number) => document.querySelectorAll('.idleTiles span')[n - 1] as HTMLElement;

const numberButton = (n: number) => screen.getByRole('button', { name: String(n) });
const lockInButton = () => screen.getByRole('button', { name: /lock in guess|locking in/i });
const revealButton = () => screen.getByRole('button', { name: /reveal guess|revealing/i });
const queryLockIn = () => screen.queryByRole('button', { name: /lock in guess|locking in/i });
const queryReveal = () => screen.queryByRole('button', { name: /reveal guess|revealing/i });

describe('GameComponent', () => {
  // Only Date is faked: user-event and findBy* still need real timers.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Number(NOW_SECONDS) * 1000);
    chain.id = 31337;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('before playing', () => {
    // The steps before the first guess (connect, register) are the page's
    // (NextStep); the game only shows for a registered player. It still
    // holds back if it is ever shown without one.
    it('lets nothing be sent while the player is not known', () => {
      renderGame({ player: undefined });
      expect(numberButton(1)).toBeDisabled();
      expect(lockInButton()).toBeDisabled();
      expect(screen.queryByText(/connect your wallet|register in your profile/i)).not.toBeInTheDocument();
    });

    it('needs a number before Lock in guess is enabled', async () => {
      const { user } = renderGame();
      expect(screen.getByText('Ready to play')).toBeInTheDocument();
      expect(screen.getByText(`${DESCRIPTION} Guess correctly and earn 7 points.`)).toBeInTheDocument();
      // Where the guess is kept is said once it is locked in, not here.
      expect(screen.queryByText(/saved here|forfeit/)).not.toBeInTheDocument();
      // The card's status area is there before anything goes wrong, so a
      // message that appears in it is announced.
      expect(commitRegion()).toBeEmptyDOMElement();
      expect(lockInButton()).toBeDisabled();

      await user.click(numberButton(2));
      expect(numberButton(2)).toHaveAttribute('aria-pressed', 'true');
      expectSendable(lockInButton());
      expect(queryReveal()).not.toBeInTheDocument();
    });

    it('states the reward and cooldown read from the contract', () => {
      renderGame({ player: player({ registered: false }), cooldownTime: 2n * ONE_DAY });
      expect(
        screen.getByText(`${DESCRIPTION} Guess correctly and earn 7 points.`),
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
        screen.getByText(`${DESCRIPTION} Guess correctly to earn points.`),
      ).toBeInTheDocument();
      // No cooldown chip until the length is known: a bare "Cooldown" badge
      // would read as "you're on cooldown".
      expect(screen.queryByText(/cooldown/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/ready to play/i)).not.toBeInTheDocument();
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

  describe('the board headline', () => {
    const headline = () => screen.getByRole('heading', { level: 1 });
    const flaps = () =>
      [...document.querySelectorAll('.flapWord')].map((word) => word.textContent?.trim());

    it('asks for a pick when the game is ready', () => {
      renderGame();
      expect(headline()).toHaveAccessibleName('Pick one');
      expect(flaps()).toEqual(['PICK', 'ONE']);
    });

    it('becomes a clock during the cooldown, under a title that holds still', () => {
      renderGame({
        player: player({
          lastPlayed: NOW_SECONDS - 60n,
          nextPlayAt: NOW_SECONDS - 60n + ONE_DAY,
        }),
      });
      expect(headline()).toHaveAccessibleName('Next play');
      expect(flaps()).toEqual(['23H', '59M']);
    });

    it('says the guess is in while it waits to be revealed', () => {
      const hash = seedSecret(2n);
      renderGame({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });
      expect(headline()).toHaveAccessibleName('All in');
      expect(flaps()).toEqual(['ALL', 'IN']);
    });

    it('lights the locked-in tile beside it, the other two blank, through the reveal', async () => {
      const hash = seedSecret(2n);
      const tx = controlledWrite<typeof LOSS>();
      vi.mocked(revealGuess).mockImplementation(tx.impl);
      const { user } = renderGame({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });
      expect(stillTiles()).toEqual(['', '2', '']);
      expect(litTiles()).toEqual(['2']);
      expect(document.querySelector('.idleTiles')).toHaveAttribute('aria-hidden', 'true');

      // While the reveal is sent, and with the result up during the cooldown.
      await user.click(revealButton());
      expect(litTiles()).toEqual(['2']);
      tx.resolve(LOSS);
      await screen.findByText('You guessed 2, the number was 3.');
      // A loss is its own picture: the guess goes grey beside the number
      // that was drawn, and nothing stays lit.
      expect(litTiles()).toEqual([]);
      expect(stillTiles()).toEqual(['', '2', '3']);
      expect(tile(2)).toHaveClass('missed');
      expect(tile(3)).toHaveClass('drawn');
    });

    it('keeps the played tile lit on a win, the other two blank', async () => {
      const hash = seedSecret(2n);
      vi.mocked(revealGuess).mockResolvedValue(WIN);
      const { user } = renderGame({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });

      await user.click(revealButton());
      await screen.findByText('You won! +7 points');
      expect(litTiles()).toEqual(['2']);
      expect(stillTiles()).toEqual(['', '2', '']);
    });

    it('rests on the result during the cooldown: no dead button, focus on the outcome', async () => {
      const hash = seedSecret(2n);
      vi.mocked(revealGuess).mockImplementation(async () => {
        forgetCommitSecret(appSecretScope(ADDRESS), hash);
        return WIN;
      });
      // The refresh after the reveal: the commit is gone, the cooldown runs.
      const onPlayed = vi.fn(async () => {
        view.rerender({
          player: player({ lastPlayed: NOW_SECONDS - 60n, nextPlayAt: NOW_SECONDS - 60n + ONE_DAY }),
        });
      });
      const view = renderGame({ onPlayed, player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });

      await view.user.click(revealButton());

      const outcome = await screen.findByText('You won! +7 points');
      expect(headline()).toHaveAccessibleName('You won');
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      // The headline is the result, so the chip says when the next play is.
      expect(screen.getByText(/^Next play in 23h 59m/)).toHaveClass('boardChip');
      expectOutcomeFocused(outcome);
    });

    it('holds while a write is sent, then lands on the result', async () => {
      const hash = seedSecret(2n);
      const tx = controlledWrite<typeof LOSS>();
      vi.mocked(revealGuess).mockImplementation(tx.impl);
      const { user } = renderGame({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });

      await user.click(revealButton());
      expect(flaps()).toEqual(['HOLD', 'TIGHT']);

      tx.resolve(LOSS);
      expect(await screen.findByText('You guessed 2, the number was 3.')).toBeInTheDocument();
      expect(headline()).toHaveAccessibleName('No luck');
      expect(flaps()).toEqual(['NO', 'LUCK']);
    });

    it('says so when the reveal window has passed', () => {
      const hash = seedSecret(2n);
      renderGame({ player: committedPlayer(hash, { commitExpired: true }), latestBlock: COMMIT_BLOCK });
      expect(flaps()).toEqual(['TOO', 'LATE']);
    });
  });

  describe('the reveal in motion', () => {
    const board = () => document.querySelector('.board') as HTMLElement;
    const chips = () => document.querySelectorAll('.idleTiles .chip');

    it('shutters the picked tile while the guess is locked in, and while it waits', async () => {
      const tx = controlledWrite<Hex>();
      vi.mocked(commitGuess).mockImplementation(tx.impl);
      const { user } = renderGame();
      expect(board()).not.toHaveClass('locking');

      await user.click(numberButton(2));
      await user.click(lockInButton());
      expect(board()).toHaveClass('locking');
      expect(numberButton(2)).toHaveClass('selected');
    });

    it('rests shuttered on a guess that waits to be revealed', () => {
      const hash = seedSecret(2n);
      renderGame({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });
      expect(board()).toHaveClass('locked');
    });

    it('spins the flaps only while the reveal is on its way', async () => {
      const hash = seedSecret(2n);
      const tx = controlledWrite<typeof WIN>();
      vi.mocked(revealGuess).mockImplementation(tx.impl);
      const { user } = renderGame({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });
      expect(board()).not.toHaveClass('spinning');

      await user.click(revealButton());
      expect(board()).toHaveClass('spinning');

      tx.resolve(WIN);
      await screen.findByText('You won! +7 points');
      expect(board()).not.toHaveClass('spinning');
    });

    it('has the result in the live region in the same render as the payoff, not after it', async () => {
      const hash = seedSecret(2n);
      const tx = controlledWrite<typeof WIN>();
      vi.mocked(revealGuess).mockImplementation(tx.impl);
      const { user } = renderGame({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });
      await user.click(revealButton());
      // Mounted before the result: what appears in it is announced.
      const region = txRegion();

      tx.resolve(WIN);
      await screen.findByText('You won! +7 points');

      // The payoff is still playing, and the words are already there.
      expect(tile(2)).toHaveClass('stamp');
      expect(chips().length).toBeGreaterThan(0);
      expect(txRegion()).toBe(region);
      expect(region).toHaveTextContent('You won! +7 points');
      expect(region).toHaveTextContent('You guessed 2, the number was 2.');
    });

    it('plays a loss as a droop of the played tile, with no burst', async () => {
      const hash = seedSecret(2n);
      vi.mocked(revealGuess).mockResolvedValue(LOSS);
      const { user } = renderGame({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });

      await user.click(revealButton());
      await screen.findByText('You guessed 2, the number was 3.');
      expect(tile(2)).toHaveClass('missed', 'droop');
      expect(chips()).toHaveLength(0);
    });

    it('cuts the payoff short on any key press, and leaves the result standing', async () => {
      const hash = seedSecret(2n);
      vi.mocked(revealGuess).mockResolvedValue(WIN);
      const { user } = renderGame({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });
      await user.click(revealButton());
      await screen.findByText('You won! +7 points');
      expect(chips().length).toBeGreaterThan(0);

      await user.keyboard('{Tab}');
      expect(chips()).toHaveLength(0);
      expect(tile(2)).not.toHaveClass('stamp');
      expect(tile(2)).toHaveClass('lit');
      expect(screen.getByText('You won! +7 points')).toBeInTheDocument();
    });

    it('does not replay the payoff when the card remounts on a stored result', async () => {
      const hash = seedSecret(2n);
      vi.mocked(revealGuess).mockResolvedValue(WIN);
      const view = renderGame({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });
      await view.user.click(revealButton());
      await screen.findByText('You won! +7 points');

      view.remount();
      expect(screen.getByText('You won! +7 points')).toBeInTheDocument();
      expect(chips()).toHaveLength(0);
      expect(tile(2)).not.toHaveClass('stamp');
    });

    it('lights one lamp per streak level, none once the streak has lapsed', () => {
      const lit = () => document.querySelectorAll('.boardLamps .lamp.lit');
      const view = renderGame({
        player: player({ currentStreak: 3n, streakDeadline: NOW_SECONDS + ONE_DAY }),
      });
      expect(document.querySelector('.boardLamps')).toHaveAttribute('aria-hidden', 'true');
      expect(lit()).toHaveLength(3);

      view.rerender({ player: player({ currentStreak: 3n, streakDeadline: NOW_SECONDS - 1n }) });
      expect(lit()).toHaveLength(0);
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
      // The flaps are the clock, under their label; no chip repeats them.
      expect(screen.getByText('Next play in')).toHaveClass('boardLabel');
      expect(document.querySelector('.boardChip')).not.toBeInTheDocument();
      // One line instead of the how-to, and nothing dead to press.
      expect(
        screen.getByText('You can play again in 23h 59m 0s. A right guess pays 7 points.'),
      ).toBeInTheDocument();
      expect(screen.queryByText(DESCRIPTION, { exact: false })).not.toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(stillTiles()).toEqual(['1', '2', '3']);
    });

    it('leaves the reward out of the cooldown line until it is read', () => {
      renderGame({
        player: player({ lastPlayed: NOW_SECONDS - 60n, nextPlayAt: NOW_SECONDS - 60n + ONE_DAY }),
        winReward: undefined,
      });
      expect(screen.getByText('You can play again in 23h 59m 0s.')).toBeInTheDocument();
    });

    it('brings the tiles and the button back when the cooldown runs out', () => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
      vi.setSystemTime(Number(NOW_SECONDS) * 1000);
      renderGame({
        player: player({ lastPlayed: NOW_SECONDS - ONE_DAY + 2n, nextPlayAt: NOW_SECONDS + 2n }),
      });
      expect(queryLockIn()).not.toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(3_000);
      });

      expect(numberButton(1)).toBeEnabled();
      expect(lockInButton()).toBeInTheDocument();
      expect(screen.getByText('Ready to play')).toHaveClass('boardChip', 'ready');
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
      expect(screen.getByText('You can play again in 1h 0m 0s.', { exact: false })).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('says play is paused, not ready, while the wallet is on the wrong network', () => {
      render(
        <WriteGateContext value={{ blocked: true, reasonId: 'why' }}>
          <GameComponent
            address={ADDRESS}
            player={player(cooldownOver)}
            cooldownTime={ONE_DAY}
            winReward={WIN_REWARD}
            onPlayed={async () => {}}
          />
        </WriteGateContext>,
      );
      expect(screen.getByText('Paused: wrong network')).not.toHaveClass('ready');
      expect(screen.queryByText('Ready to play')).not.toBeInTheDocument();
    });

    it('says a guess waiting to be revealed is paused too', () => {
      const hash = seedSecret(2n);
      render(
        <WriteGateContext value={{ blocked: true, reasonId: 'why' }}>
          <GameComponent
            address={ADDRESS}
            player={committedPlayer(hash)}
            latestBlock={COMMIT_BLOCK}
            cooldownTime={ONE_DAY}
            winReward={WIN_REWARD}
            onPlayed={async () => {}}
          />
        </WriteGateContext>,
      );
      expect(screen.getByText('Paused: wrong network')).toBeInTheDocument();
      expect(screen.queryByText('Reveal pending')).not.toBeInTheDocument();
    });

    it("doesn't say ready while a guess is on its way", async () => {
      const tx = controlledWrite<Hex>();
      vi.mocked(commitGuess).mockImplementation(tx.impl);
      const { user } = renderGame({ player: player(cooldownOver) });
      expect(screen.getByText('Ready to play')).toBeInTheDocument();

      await user.click(numberButton(2));
      await user.click(lockInButton());

      expect(screen.queryByText('Ready to play')).not.toBeInTheDocument();
      expect(document.querySelector('.boardChip')).not.toBeInTheDocument();
    });

    it('lets a returning player play before the config loads', () => {
      renderGame({ player: player(cooldownOver), cooldownTime: undefined });
      expect(screen.getByText('Ready to play')).toBeInTheDocument();
      expect(numberButton(1)).toBeEnabled();
    });
  });

  describe('locking in a guess', () => {
    it('locks the game while the commit is pending, then asks to reveal', async () => {
      const tx = controlledWrite<Hex>();
      vi.mocked(commitGuess).mockImplementation(tx.impl);
      const { onPlayed, user } = renderGame();

      await user.click(numberButton(2));
      await user.click(lockInButton());

      const pendingButton = screen.getByRole('button', { name: /locking in/i });
      expectBusy(pendingButton);
      // Keyboard focus stays on the button while the write runs.
      expect(pendingButton).toHaveFocus();
      expect(numberButton(1)).toBeDisabled();
      expect(txRegion()).toHaveTextContent(AWAITING_WALLET);

      tx.submit();
      expect(txRegion()).toHaveTextContent(WAITING);
      expect(screen.getByText(TX_HASH)).toBeInTheDocument();
      expectBusy(pendingButton);

      tx.resolve(commitHashOf(2n, SALT, ADDRESS));
      expect(await screen.findByText(LOCKED_IN)).toBeInTheDocument();
      expect(commitGuess).toHaveBeenCalledExactlyOnceWith(ADDRESS, 2n, expect.any(Function));
      expect(onPlayed).toHaveBeenCalledOnce();
      // The guess is cleared after a confirmed commit.
      expect(numberButton(2)).toHaveAttribute('aria-pressed', 'false');
    });

    it('turns the button into Reveal guess, keeping focus, once the commit shows on chain', async () => {
      const hash = seedSecret(2n);
      vi.mocked(commitGuess).mockResolvedValue(hash);
      vi.mocked(revealGuess).mockResolvedValue(WIN);
      // The refresh after the commit brings the committed player, as
      // usePlayerData's refresh would.
      const onPlayed = vi.fn(async () => {
        view.rerender({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });
      });
      const view = renderGame({ onPlayed });

      await view.user.click(numberButton(2));
      await view.user.click(lockInButton());

      expect(await screen.findByText(LOCKED_IN)).toBeInTheDocument();
      // Said once, by the confirmation; the hint below it starts "Guess: 2."
      expect(screen.getAllByText(/is locked in/)).toHaveLength(1);
      expect(screen.getByText(NO_COUNT_HINT(2))).toBeInTheDocument();
      expect(screen.getByText('Reveal pending')).toBeInTheDocument();
      const reveal = revealButton();
      expect(reveal).toHaveFocus();
      expectSendable(reveal);
      expect(queryLockIn()).not.toBeInTheDocument();

      // Revealing from here: the one status area moves on to the reveal and
      // focus lands on its result once the button goes away.
      await view.user.click(reveal);
      expect(await screen.findByText('You won! +7 points')).toBeInTheDocument();
      expect(screen.queryByText(LOCKED_IN)).not.toBeInTheDocument();
      expectOutcomeFocused(screen.getByText('You won! +7 points'));
    });

    it('turns a contract revert into a plain message', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const revert = cooldownRevert(NOW_SECONDS + 3n * 3600n + 12n * 60n);
      vi.mocked(commitGuess).mockRejectedValue(revert);
      const { user } = renderGame();

      await user.click(numberButton(1));
      await user.click(lockInButton());

      expect(await screen.findByText('You can play again in 3h 12m.')).toBeInTheDocument();
      expect(lockInButton()).toBeEnabled();
      expect(console.error).toHaveBeenCalledExactlyOnceWith(revert);
    });

    it("says nothing was sent when the browser won't save the guess", async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const message =
        "Your browser didn't let this site save your guess, so nothing was sent. Allow site data for this page and try again.";
      vi.mocked(commitGuess).mockRejectedValue(new UserFacingError(message));
      const { user } = renderGame();

      await user.click(numberButton(3));
      await user.click(lockInButton());

      expect(await screen.findByText(message)).toBeInTheDocument();
      // The guess is kept and the button can send again.
      expect(numberButton(3)).toHaveAttribute('aria-pressed', 'true');
      expectSendable(lockInButton());
    });

    it('explains a rejected wallet prompt and leaves the game playable', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const rejection = new UserRejectedRequestError(new Error('User denied'));
      vi.mocked(commitGuess).mockRejectedValue(rejection);
      const { onPlayed, user } = renderGame();

      await user.click(numberButton(3));
      await user.click(lockInButton());

      expect(await screen.findByText('Transaction rejected in wallet.')).toBeInTheDocument();
      // The guess is kept, so trying again is one click.
      expect(numberButton(3)).toHaveAttribute('aria-pressed', 'true');
      expectSendable(lockInButton());
      expect(lockInButton()).toHaveTextContent('Lock in guess');
      // Nothing was sent, so nothing to refresh.
      expect(onPlayed).not.toHaveBeenCalled();
      expect(console.warn).toHaveBeenCalledExactlyOnceWith(rejection);
      expect(console.error).not.toHaveBeenCalled();
    });

    it('says why Lock in guess is disabled while a commit is unconfirmed', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(commitGuess).mockImplementation(async (_from, _guess, onSubmitted) => {
        onSubmitted?.(TX_HASH);
        throw new ReceiptUnavailableError(TX_HASH, new Error('timeout'));
      });
      const { user } = renderGame();

      await user.click(numberButton(2));
      await user.click(lockInButton());

      expect(await screen.findByText(/couldn't confirm the transaction yet/)).toBeInTheDocument();
      expectBusy(lockInButton());
      // A click on the busy button sends nothing.
      await user.click(lockInButton());
      expect(commitGuess).toHaveBeenCalledOnce();
      expect(lockInButton()).toHaveAccessibleDescription(
        "Sending again is paused so it isn't sent twice.",
      );
    });

    it("doesn't offer Reveal while the commit that made it is unconfirmed", async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(commitGuess).mockImplementation(async (_from, _guess, onSubmitted) => {
        onSubmitted?.(TX_HASH);
        throw new ReceiptUnavailableError(TX_HASH, new Error('timeout'));
      });
      const { rerender, user } = renderGame();
      await user.click(numberButton(2));
      await user.click(lockInButton());
      await screen.findByText(/couldn't confirm the transaction yet/);

      // It did land: the player now shows it, but the commit is still
      // unconfirmed here, so nothing else may be sent until Check again.
      rerender({ player: committedPlayer(seedSecret(2n)), latestBlock: COMMIT_BLOCK });

      expectBusy(revealButton());
      expect(revealButton()).toHaveAccessibleDescription(
        "Sending again is paused so it isn't sent twice.",
      );
      await user.click(revealButton());
      expect(revealGuess).not.toHaveBeenCalled();
    });

    it("blocks a new commit when the page couldn't refresh after the last one", async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(commitGuess).mockResolvedValue(commitHashOf(2n, SALT, ADDRESS));
      const onPlayed = vi.fn(async () => {
        throw new Error('node down');
      });
      // The player on screen is stale: still ready, no commit.
      const { user } = renderGame({ onPlayed, player: player(cooldownOver) });

      await user.click(numberButton(2));
      await user.click(lockInButton());

      expect(
        await screen.findByText(/Confirmed, but the page couldn't refresh/),
      ).toBeInTheDocument();
      expect(numberButton(1)).toBeDisabled();
      expect(lockInButton()).toBeDisabled();
      expect(commitGuess).toHaveBeenCalledOnce();
    });
  });

  describe('revealing', () => {
    it("doesn't reveal while the page couldn't refresh after the commit", async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const hash = seedSecret(2n);
      vi.mocked(commitGuess).mockResolvedValue(hash);
      const onPlayed = vi.fn(async () => {
        throw new Error('node down');
      });
      const { rerender, user } = renderGame({ onPlayed, player: player(cooldownOver) });
      await user.click(numberButton(2));
      await user.click(lockInButton());
      await screen.findByText(/Confirmed, but the page couldn't refresh/);

      // Something else brought the player in, but this card's commit still
      // says the page is out of date.
      rerender({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });
      expect(revealButton()).toBeDisabled();
      await user.click(revealButton());
      expect(revealGuess).not.toHaveBeenCalled();
    });


    it('offers Reveal right after the commit, with the time left to do it', () => {
      chain.id = SEPOLIA;
      const hash = seedSecret(2n);
      // Same block as the commit: the reveal mines in the next one, so it is
      // never held back until a newer block shows. 256 blocks of 12 s.
      renderGame({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });

      expectSendable(revealButton());
      expect(
        screen.getByText(`Guess: 2. About 52 minutes left to reveal it. ${SAVED_HERE}`),
      ).toBeInTheDocument();
      expect(screen.getByText('Reveal pending')).toBeInTheDocument();
      expect(screen.queryByText(/Next play in/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '1' })).not.toBeInTheDocument();
      expect(queryLockIn()).not.toBeInTheDocument();
    });

    it('gives no block count on a local chain, where blocks only come with transactions', () => {
      const hash = seedSecret(2n);
      renderGame({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });
      expectSendable(revealButton());
      expect(screen.getByText(NO_COUNT_HINT(2))).toBeInTheDocument();
      expect(screen.queryByText(/block/)).not.toBeInTheDocument();
    });

    it('offers Reveal before the block number is known, without a count', () => {
      chain.id = SEPOLIA;
      const hash = seedSecret(3n);
      renderGame({ player: committedPlayer(hash), latestBlock: undefined });

      expectSendable(revealButton());
      expect(screen.getByText(NO_COUNT_HINT(3))).toBeInTheDocument();
    });

    it('ignores a block number from before the commit (a stale read)', () => {
      chain.id = SEPOLIA;
      const hash = seedSecret(2n);
      renderGame({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK - 50n });
      expectSendable(revealButton());
      expect(screen.getByText(NO_COUNT_HINT(2))).toBeInTheDocument();
    });

    // The reveal mines in the block after the latest one, and must land by
    // revealDeadlineBlock.
    it('still offers Reveal with one block left', () => {
      chain.id = SEPOLIA;
      const hash = seedSecret(2n);
      renderGame({ player: committedPlayer(hash), latestBlock: DEADLINE - 1n });
      expectSendable(revealButton());
      expect(
        screen.getByText(`Guess: 2. Less than a minute left to reveal it. ${SAVED_HERE}`),
      ).toBeInTheDocument();
    });

    it('treats the commit as expired once the latest block is the deadline', () => {
      const hash = seedSecret(2n);
      renderGame({ player: committedPlayer(hash), latestBlock: DEADLINE });
      expect(queryReveal()).not.toBeInTheDocument();
      expect(screen.getByText(WINDOW_PASSED)).toBeInTheDocument();
    });

    it('says the guess can still be revealed when the browser blocks site data, and re-reads it', () => {
      const hash = seedSecret(2n);
      const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new DOMException('denied', 'SecurityError');
      });
      const { rerender } = renderGame({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });

      expect(within(commitRegion()).getByText(STORAGE_BLOCKED)).toBeInTheDocument();
      expect(screen.queryByText(OTHER_DEVICE)).not.toBeInTheDocument();
      expect(screen.queryByText(/counts as a loss/)).not.toBeInTheDocument();
      expect(queryReveal()).not.toBeInTheDocument();

      // Allowed again: the next render reads it, no reload of the card needed.
      getItem.mockRestore();
      rerender({ latestBlock: COMMIT_BLOCK + 1n });
      expectSendable(revealButton());
      expect(screen.queryByText(STORAGE_BLOCKED)).not.toBeInTheDocument();
    });

    it('offers only Reveal once the cooldown is over too', () => {
      const hash = seedSecret(2n);
      renderGame({ player: committedPlayer(hash, cooldownOver), latestBlock: COMMIT_BLOCK + 10n });

      expectSendable(revealButton());
      expect(queryLockIn()).not.toBeInTheDocument();
      expect(screen.queryByText(REPLACES)).not.toBeInTheDocument();
    });

    it('reveals with the saved guess and salt and shows the result', async () => {
      const hash = seedSecret(2n);
      const tx = controlledWrite<GameResult>();
      vi.mocked(revealGuess).mockImplementation(tx.impl);
      const { onPlayed, user } = renderGame({
        player: committedPlayer(hash),
        latestBlock: COMMIT_BLOCK,
      });

      await user.click(revealButton());
      const pendingButton = screen.getByRole('button', { name: /revealing/i });
      expectBusy(pendingButton);
      expect(pendingButton).toHaveFocus();
      expect(txRegion()).toHaveTextContent(AWAITING_WALLET);
      tx.submit();
      expect(txRegion()).toHaveTextContent(WAITING);

      tx.resolve(WIN);
      expect(await screen.findByText('You won! +7 points')).toBeInTheDocument();
      expect(screen.getByText('You guessed 2, the number was 2.')).toBeInTheDocument();
      // The result is the confirmation, announced politely.
      expect(txRegion()).toHaveTextContent('You won! +7 points');
      expect(revealGuess).toHaveBeenCalledExactlyOnceWith(
        ADDRESS,
        { guess: 2n, salt: SALT },
        expect.any(Function),
      );
      expect(onPlayed).toHaveBeenCalledOnce();
      // The player still shows the commit until the refresh lands: only the
      // result is shown, nothing to send.
      expect(queryReveal()).not.toBeInTheDocument();
      expect(screen.queryByText(OTHER_DEVICE)).not.toBeInTheDocument();
      expectOutcomeFocused(screen.getByText('You won! +7 points'));
    });

    it('shows a loss with the correct number', async () => {
      const hash = seedSecret(2n);
      vi.mocked(revealGuess).mockResolvedValue(LOSS);
      const { user } = renderGame({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });

      await user.click(revealButton());

      expect(await screen.findByText('Not this time')).toBeInTheDocument();
      expect(screen.getByText('You guessed 2, the number was 3.')).toBeInTheDocument();
    });

    it('says "point" for a reward of one, and leaves the number out while it loads', async () => {
      const hash = seedSecret(2n);
      vi.mocked(revealGuess).mockResolvedValue(WIN);
      const { user } = renderGame({
        player: committedPlayer(hash),
        latestBlock: COMMIT_BLOCK,
        winReward: 1n,
      });
      // With a guess in, the console leads with where it is kept, not with
      // how to pick one.
      expect(screen.getByText(NO_COUNT_HINT(2))).toHaveClass('description');
      expect(screen.queryByText(DESCRIPTION, { exact: false })).not.toBeInTheDocument();
      await user.click(revealButton());
      expect(await screen.findByText('You won! +1 point')).toBeInTheDocument();
    });

    it('shows a win without a number while the reward is still loading', async () => {
      const hash = seedSecret(2n);
      vi.mocked(revealGuess).mockResolvedValue(WIN);
      const { user } = renderGame({
        player: committedPlayer(hash),
        latestBlock: COMMIT_BLOCK,
        winReward: undefined,
      });
      await user.click(revealButton());
      expect(await screen.findByText('You won!')).toBeInTheDocument();
      expect(screen.queryByText(/points$/)).not.toBeInTheDocument();
    });

    it("doesn't call a mined reveal unrevealable when the page couldn't refresh", async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const hash = seedSecret(2n);
      // As revealGuess does once the reveal is mined.
      vi.mocked(revealGuess).mockImplementation(async () => {
        forgetCommitSecret(appSecretScope(ADDRESS), hash);
        return WIN;
      });
      const onPlayed = vi.fn(async () => {
        throw new Error('node down');
      });
      const { user } = renderGame({
        onPlayed,
        player: committedPlayer(hash),
        latestBlock: COMMIT_BLOCK,
      });

      await user.click(revealButton());

      expect(await screen.findByText('You won! +7 points')).toBeInTheDocument();
      expect(screen.getByText(/Confirmed, but the page couldn't refresh/)).toBeInTheDocument();
      expect(screen.queryByText(OTHER_DEVICE)).not.toBeInTheDocument();
      expect(queryReveal()).not.toBeInTheDocument();
      expect(queryLockIn()).not.toBeInTheDocument();
      // Nor still say the guess is waiting to be revealed.
      expect(screen.queryByText(/is locked in/)).not.toBeInTheDocument();
      expect(screen.queryByText(/^Guess: /)).not.toBeInTheDocument();
    });

    it('still shows only the result after a remount, while the player is stale', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const hash = seedSecret(2n);
      vi.mocked(revealGuess).mockImplementation(async () => {
        forgetCommitSecret(appSecretScope(ADDRESS), hash);
        return WIN;
      });
      const onPlayed = vi.fn(async () => {
        throw new Error('node down');
      });
      const view = renderGame({ onPlayed, player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });
      await view.user.click(revealButton());
      expect(await screen.findByText('You won! +7 points')).toBeInTheDocument();

      // The new card finds no secret for the commit the stale player shows.
      view.remount();

      expect(screen.getByText('You won! +7 points')).toBeInTheDocument();
      expect(screen.queryByText(OTHER_DEVICE)).not.toBeInTheDocument();
      expect(queryLockIn()).not.toBeInTheDocument();
    });

    it('shows the result with nothing to send when the player failed to reload', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const hash = seedSecret(2n);
      vi.mocked(revealGuess).mockImplementation(async () => {
        forgetCommitSecret(appSecretScope(ADDRESS), hash);
        return WIN;
      });
      // usePlayerData drops the player when its refetch fails.
      const onPlayed = vi.fn(async () => {
        view.rerender({ player: undefined, latestBlock: undefined });
        throw new Error('node down');
      });
      const view = renderGame({ onPlayed, player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });

      await view.user.click(revealButton());

      expect(await screen.findByText('You won! +7 points')).toBeInTheDocument();
      expect(screen.getByText(/Confirmed, but the page couldn't refresh/)).toBeInTheDocument();
      expect(queryReveal()).not.toBeInTheDocument();
      expect(numberButton(1)).toBeDisabled();
      expect(lockInButton()).toBeDisabled();
    });

    it("says the game was played, not failed, when its result can't be read", async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const hash = seedSecret(2n);
      const message = "You played, but the result couldn't be read. Check your score.";
      vi.mocked(revealGuess).mockRejectedValue(new ResultUnreadableError(TX_HASH, message));
      const { onPlayed, user } = renderGame({
        player: committedPlayer(hash),
        latestBlock: COMMIT_BLOCK,
      });

      await user.click(revealButton());

      expect(await screen.findByText(message)).toBeInTheDocument();
      // Not announced as a failure, and the hash is there to look it up.
      expect(txRegion()).toHaveTextContent(message);
      expect(screen.getByText(TX_HASH)).toBeInTheDocument();
      expect(onPlayed).toHaveBeenCalledOnce();
      expect(queryReveal()).not.toBeInTheDocument();
    });

    it('finishes an unconfirmed reveal with Check again, reading its result', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const hash = seedSecret(2n);
      vi.mocked(revealGuess).mockImplementation(async (_from, _secret, onSubmitted) => {
        onSubmitted?.(TX_HASH);
        throw new ReceiptUnavailableError(TX_HASH, new Error('timeout'));
      });
      const mined = { status: 'success', logs: [] } as unknown as TransactionReceipt;
      vi.mocked(findTransactionReceipt).mockResolvedValue(mined);
      vi.mocked(readGameResult).mockReturnValue(LOSS);
      const { onPlayed, user } = renderGame({
        player: committedPlayer(hash),
        latestBlock: COMMIT_BLOCK,
      });

      await user.click(revealButton());
      await screen.findByText(/couldn't confirm the transaction yet/);
      expectBusy(revealButton());
      expect(revealButton()).toHaveAccessibleDescription(
        "Sending again is paused so it isn't sent twice.",
      );

      await user.click(screen.getByRole('button', { name: /check again/i }));

      expect(await screen.findByText('Not this time')).toBeInTheDocument();
      expect(readGameResult).toHaveBeenCalledWith(mined);
      expect(onPlayed).toHaveBeenCalledOnce();
    });

    it('clears the previous result when locking in a new guess', async () => {
      const hash = seedSecret(2n);
      vi.mocked(revealGuess).mockResolvedValue(WIN);
      const commit = controlledWrite<Hex>();
      vi.mocked(commitGuess).mockImplementation(commit.impl);
      const { rerender, user } = renderGame({
        player: committedPlayer(hash),
        latestBlock: COMMIT_BLOCK,
      });
      await user.click(revealButton());
      expect(await screen.findByText('You won! +7 points')).toBeInTheDocument();

      // A day later: revealed, cooldown over.
      rerender({ player: player(cooldownOver), latestBlock: undefined });
      expect(screen.getByText('You won! +7 points')).toBeInTheDocument();
      await user.click(numberButton(1));
      await user.click(lockInButton());

      expect(screen.queryByText('You won! +7 points')).not.toBeInTheDocument();
      expect(txRegion()).toHaveTextContent(AWAITING_WALLET);
    });
  });

  describe("a commit that can't be revealed here", () => {
    it('explains a commit made on another device, with the cooldown', () => {
      // On chain, but this browser has no secret for it.
      renderGame({
        player: committedPlayer(commitHashOf(2n, SALT, ADDRESS)),
        latestBlock: COMMIT_BLOCK,
      });

      expect(within(commitRegion()).getByText(OTHER_DEVICE)).toBeInTheDocument();
      expect(screen.getByText('You can play again in 23h 59m 0s.')).toBeInTheDocument();
      expect(queryReveal()).not.toBeInTheDocument();
      expect(lockInButton()).toBeDisabled();
      expect(screen.queryByText(REPLACES)).not.toBeInTheDocument();
    });

    // A screen reader re-reads a live region whenever its text changes: the
    // countdown that ticks every second stays out of it.
    it("keeps the commit's status area still while the cooldown counts down", () => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
      vi.setSystemTime(Number(NOW_SECONDS) * 1000);
      renderGame({
        player: committedPlayer(commitHashOf(2n, SALT, ADDRESS)),
        latestBlock: COMMIT_BLOCK,
      });
      const before = commitRegion().textContent;
      expect(before).toContain(OTHER_DEVICE);

      act(() => {
        vi.advanceTimersByTime(3_000);
      });

      expect(screen.getByText('You can play again in 23h 58m 57s.')).toBeInTheDocument();
      expect(commitRegion().textContent).toBe(before);
    });

    it('lets a new guess replace it once the cooldown is over', async () => {
      vi.mocked(commitGuess).mockResolvedValue(commitHashOf(1n, SALT, ADDRESS));
      const { user } = renderGame({
        player: committedPlayer(commitHashOf(2n, SALT, ADDRESS), cooldownOver),
        latestBlock: COMMIT_BLOCK,
      });

      expect(screen.getByText(OTHER_DEVICE)).toBeInTheDocument();
      expect(screen.getByText(`You can play again now. ${REPLACES}`)).toBeInTheDocument();
      await user.click(numberButton(1));
      expectSendable(lockInButton());
      await user.click(lockInButton());
      expect(commitGuess).toHaveBeenCalledExactlyOnceWith(ADDRESS, 1n, expect.any(Function));
    });

    it("doesn't use a secret saved for another account", () => {
      const hash = commitHashOf(2n, SALT, ADDRESS);
      const other = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
      // Written raw: saveCommitSecret refuses an entry whose hash isn't the
      // account's own, which is exactly the case this test needs.
      localStorage.setItem(
        secretsStorageKey(appSecretScope(other)),
        JSON.stringify({ [hash.toLowerCase()]: { guess: 2, salt: SALT, savedAt: 1 } }),
      );
      renderGame({ player: committedPlayer(hash), latestBlock: COMMIT_BLOCK });
      expect(screen.getByText(OTHER_DEVICE)).toBeInTheDocument();
    });

    it('says the reveal window passed, from the contract', () => {
      const hash = seedSecret(2n);
      renderGame({
        player: committedPlayer(hash, { commitExpired: true }),
        latestBlock: undefined,
      });

      expect(screen.getByText(WINDOW_PASSED)).toBeInTheDocument();
      expect(screen.getByText('You can play again in 23h 59m 0s.')).toBeInTheDocument();
      expect(queryReveal()).not.toBeInTheDocument();
      expect(screen.queryByText(OTHER_DEVICE)).not.toBeInTheDocument();
    });

    it('says the reveal window passed once the chain is past it, before the player reloads', () => {
      const hash = seedSecret(2n);
      renderGame({
        player: committedPlayer(hash, { commitExpired: false, ...cooldownOver }),
        latestBlock: DEADLINE + 1n,
      });

      expect(within(commitRegion()).getByText(WINDOW_PASSED)).toBeInTheDocument();
      // Only a lost commit that could still be revealed elsewhere is "replaced".
      expect(screen.getByText('You can play again now.')).toBeInTheDocument();
      expect(screen.queryByText(REPLACES, { exact: false })).not.toBeInTheDocument();
      expect(queryReveal()).not.toBeInTheDocument();
    });
  });
});
