import { use, useMemo, useRef, useState } from 'react';
import { zeroHash, type Address, type Hex } from 'viem';
import {
  commitGuess,
  readGameResult,
  revealGuess,
  type GameResult,
  type PlayerData,
} from '../../blockchain/contractFunctions';
import { chainConfig } from '../../blockchain/chainConfig';
import { appSecretScope, findCommitSecret } from '../../blockchain/commitSecrets';
import { useNow } from '../../hooks/useNow';
import { writeKey } from '../../blockchain/pendingWrites';
import { useTransaction } from '../../hooks/useTransaction';
import { WriteGateContext } from '../../hooks/writeGate';
import { clockWords, formatCooldown, formatDuration } from '../../utils/format';
import { shownStreak } from '../../utils/streak';
import { Board, IdleTiles } from '../board/Board';
import { useHandoffTarget } from '../onboarding/stepFocus';
import { TxStatus } from '../ui/TxStatus';
import { gameMoment, type GameMoment } from './gameMoment';
import { usePayoff } from './usePayoff';
import { CheckIcon, ClockIcon, CrossIcon } from '../ui/Icons';

type GameProps = {
  address?: Address;
  player?: PlayerData;
  cooldownTime?: bigint;
  winReward?: bigint;
  // The chain's latest block while a commit is pending (usePlayerData), for
  // the reveal window countdown. Undefined until read.
  latestBlock?: bigint;
  onPlayed: () => Promise<void>;
  // Changes when something above the game that could hold focus goes away
  // (the wrong-network notice), so the headline can take that focus.
  handoffKey?: string;
};

const GUESSES = [1n, 2n, 3n];

type Headline = { title: string; words: [string, string] };

// The headlines that don't depend on the clock. Both sends say the same:
// they differ in how the board moves, not in what it says.
const HOLD_TIGHT: Headline = { title: 'Hold tight', words: ['HOLD', 'TIGHT'] };
const STILL_HEADLINES: Record<Exclude<GameMoment, 'attract' | 'cooldown'>, Headline> = {
  locking: HOLD_TIGHT,
  revealing: HOLD_TIGHT,
  locked: { title: 'All in', words: ['ALL', 'IN'] },
  won: { title: 'You won', words: ['YOU', 'WON'] },
  lost: { title: 'No luck', words: ['NO', 'LUCK'] },
  late: { title: 'Too late', words: ['TOO', 'LATE'] },
  pick: { title: 'Pick one', words: ['PICK', 'ONE'] },
};

function pointsLabel(amount: bigint) {
  return `${amount.toString()} ${amount === 1n ? 'point' : 'points'}`;
}

// Sepolia: a block every 12 s, so the reveal window can be told as time.
// On a local chain blocks come only with transactions, so no count is given.
const TIMED_CHAINS: Record<number, number> = { 11155111: 12 };

// "About N minutes left", where the chain's block time is known.
function timeLeftToReveal(blocksLeft: bigint | undefined): string | undefined {
  const blockSeconds = TIMED_CHAINS[chainConfig.chainId];
  if (blocksLeft === undefined || blockSeconds === undefined) return undefined;
  const seconds = Number(blocksLeft) * blockSeconds;
  if (seconds < 60) return 'Less than a minute left to reveal it.';
  const minutes = Math.ceil(seconds / 60);
  return `About ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} left to reveal it.`;
}

// A play is two writes (#18): "Lock in guess" commits a hash of the guess and
// a random salt kept in this browser (commitSecrets), then "Reveal guess"
// sends them and gets the result. The player's on-chain commit decides which
// one is offered, so a reload, or coming back later, resumes at the reveal.
export function GameComponent({
  address,
  player,
  cooldownTime,
  winReward,
  latestBlock,
  onPlayed,
  handoffKey = '',
}: GameProps) {
  // The last onboarding step hands keyboard focus to the headline.
  const headingRef = useRef<HTMLHeadingElement>(null);
  useHandoffTarget(headingRef, handoffKey);
  const [guess, setGuess] = useState<bigint>();
  const commitTx = useTransaction<Hex>(writeKey(address, 'commit'));
  const revealTx = useTransaction<GameResult>(writeKey(address, 'reveal'));
  const now = useNow();
  // Sending is paused (the wallet is on the wrong network).
  const paused = use(WriteGateContext).blocked;

  const registered = player?.registered ?? false;
  // The contract's nextPlayAt (0 = no cooldown); only the countdown is local.
  const nextPlayAt = player?.nextPlayAt ?? 0n;
  const secondsLeft = Math.max(0, Number(nextPlayAt) - Math.floor(now / 1000));
  const onCooldown = secondsLeft > 0;
  const ready = registered && !onCooldown;

  // The commit on chain, if any.
  const commitHash = player?.commitHash ?? zeroHash;
  const committed = commitHash !== zeroHash;
  const revealMined =
    revealTx.status.phase === 'confirmed' || revealTx.status.phase === 'unreadable';
  // Its secret, if this browser has it. Read again when the on-chain commit
  // changes: commitGuess saves the secret before sending, so it is there by
  // the time the refreshed player shows the commit.
  const storedLookup = useMemo(
    () =>
      address && committed
        ? findCommitSecret(appSecretScope(address), commitHash)
        : undefined,
    [address, committed, commitHash],
  );
  // A blocked read isn't kept: it is tried again on every render, so allowing
  // site data takes effect without a remount (and the read is cheap).
  const lookup =
    storedLookup?.status === 'unavailable' && address
      ? findCommitSecret(appSecretScope(address), commitHash)
      : storedLookup;

  // A block number from before the commit is a stale read (e.g. a restarted
  // local chain): not used.
  const latest =
    latestBlock !== undefined && player !== undefined && latestBlock >= player.commitBlock
      ? latestBlock
      : undefined;
  const deadline = player?.revealDeadlineBlock ?? 0n;
  // A reveal sent now mines in the next block, which must be no later than
  // the deadline. The contract's flag is only as fresh as the last read.
  const expired =
    committed &&
    (player?.commitExpired === true || (latest !== undefined && latest >= deadline));
  // Blocks the reveal can still land in. Only a countdown: Reveal is never
  // held back on it (right after the commit, the reveal mines in the next
  // block).
  const blocksLeft = latest !== undefined && latest < deadline ? deadline - latest : undefined;

  // A reveal in flight, or mined while the player still shows its commit:
  // only its outcome is shown.
  const revealSettling = revealTx.pending || (revealMined && committed);
  // A mined commit the page couldn't refresh after: what is on screen is out
  // of date, so nothing new is sent until it is.
  const commitStale =
    (commitTx.status.phase === 'confirmed' || commitTx.status.phase === 'unreadable') &&
    commitTx.status.refreshFailed === true;

  // The secret to reveal with, only while there is one to reveal.
  const revealSecret =
    committed && !expired && !revealSettling && lookup?.status === 'found'
      ? lookup.secret
      : undefined;
  const revealable = revealSecret !== undefined;

  // Commit and reveal are one play: neither starts while the other runs or
  // is unconfirmed.
  const bothIdle = commitTx.canRun && revealTx.canRun;
  const canPick = ready && bothIdle && !commitStale && !revealable && !revealSettling;
  const canCommit = canPick && guess !== undefined;
  const canReveal = revealable && bothIdle && !commitStale;
  // Busy: aria-disabled rather than disabled, so keyboard focus stays on the
  // button; `disabled` is for what the player can't do yet.
  const busy = !bothIdle;

  const revealMode = revealTx.pending || revealable;
  const showControls = !(revealMined && committed);
  const lockDisabled = !ready || guess === undefined || commitStale;
  const revealDisabled = commitStale || (!revealable && !revealTx.pending);
  // The one status area shows the write in progress or last settled; an
  // unconfirmed commit wins, since it is what blocks sending.
  const shownTx =
    commitTx.status.phase !== 'unconfirmed' && revealTx.status.phase !== 'idle'
      ? revealTx
      : commitTx;
  const showingReveal = shownTx === revealTx;

  const winText =
    winReward === undefined ? 'You won!' : `You won! +${pointsLabel(winReward)}`;

  const result =
    revealTx.status.phase === 'confirmed' ? revealTx.status.result : undefined;

  async function handleCommit() {
    if (!canCommit || guess === undefined) return;
    // A new play: the last reveal's result goes.
    revealTx.reset();
    const outcome = await commitTx.run(
      (tx) => commitGuess(address, guess, tx.onSubmitted),
      onPlayed,
    );
    if (outcome) setGuess(undefined);
  }

  async function handleReveal() {
    if (!canReveal || !revealSecret) return;
    commitTx.reset();
    await revealTx.run(
      (tx) => revealGuess(address, revealSecret, tx.onSubmitted),
      onPlayed,
      readGameResult,
    );
  }

  // Why the on-chain commit can't be revealed here, and when the next play
  // is. While the window is open a missing secret isn't a loss yet: it may
  // be revealed from the browser that has it.
  const cooldownLine = onCooldown
    ? `You can play again in ${formatDuration(secondsLeft)}.`
    : 'You can play again now.';
  let commitWarning: string | undefined;
  let commitHint: string | undefined;
  if (committed && !revealSettling && !revealable) {
    if (expired) {
      commitWarning = "You didn't reveal this guess in time, so it counts as a loss.";
      commitHint = cooldownLine;
    } else if (lookup?.status === 'unavailable') {
      commitWarning =
        "Your browser isn't letting this site read its saved data, so your guess can't be revealed from here yet. Allow site data for this page and reload; your guess can still be revealed until the reveal time runs out.";
    } else if (lookup?.status === 'missing') {
      commitWarning =
        "This guess was locked in from another browser or device, or this site's data was cleared since. Reveal it from the browser you used to lock it in. If you can't, it counts as a loss once the reveal time runs out.";
      commitHint = onCooldown
        ? cooldownLine
        : `${cooldownLine} Locking in a new guess replaces the earlier one, which then counts as a loss.`;
    }
  }

  // "Guess: 2." rather than "is locked in": the confirmation above it says
  // that right after the commit.
  const timeLeft = timeLeftToReveal(blocksLeft);
  const lockedInHint =
    revealSecret &&
    (timeLeft
      ? `Guess: ${revealSecret.guess.toString()}. ${timeLeft} Reveal it from this browser; your guess is only saved here.`
      : `Guess: ${revealSecret.guess.toString()}. Reveal it from this browser before the reveal time runs out; your guess is only saved here.`);

  // What the flaps say, and the same in words for the heading.
  const moment = gameMoment({
    result,
    commitPending: commitTx.pending,
    revealPending: revealTx.pending,
    revealable,
    committed,
    expired,
    revealSettling,
    onCooldown,
  });
  const sending = moment === 'locking' || moment === 'revealing';
  const settled = moment === 'won' || moment === 'lost';
  // The flourish around a result that arrives now. The result's words, in
  // the status area below, never wait for it.
  const payoff = usePayoff(moment === 'won' || moment === 'lost' ? moment : undefined);
  // The lamps on the board's edge.
  const streak = player ? Number(shownStreak(player, Math.floor(now / 1000))) : undefined;
  const headline: Headline =
    moment === 'cooldown'
      ? // The title holds still while the flaps count down.
        { title: 'Next play', words: clockWords(secondsLeft) }
      : STILL_HEADLINES[moment];

  // Nothing to do until the cooldown ends: the last result, or just the
  // clock. No button and no tiles to press then, rather than dead ones. Never
  // while there is a guess to reveal, a warning about one, or a write in
  // flight or unconfirmed: those keep their button, and focus on it. (A
  // commit that can't be revealed here keeps disabled controls during the
  // cooldown on purpose: its warning refers to them.)
  const resting =
    onCooldown &&
    (moment === 'cooldown' || settled) &&
    !commitWarning &&
    !commitStale &&
    commitTx.status.phase !== 'unconfirmed' &&
    revealTx.status.phase !== 'unconfirmed';

  // The chip opposite the board's label. Left out when the flaps already are
  // the countdown.
  // It never says more than the controls can do: paused comes first while
  // there is something to send, "ready" only when a number can be picked, and
  // nothing while a write is on its way or the page is out of date (the
  // status under the button says which).
  let chip: { text: string; tone?: 'ready'; clock?: true } | undefined;
  if (paused && (revealMode || ready)) chip = { text: 'Paused: wrong network' };
  else if (sending) chip = undefined;
  else if (revealMode) chip = { text: 'Reveal pending', clock: true };
  else if (canPick) chip = { text: 'Ready to play', tone: 'ready', clock: true };
  else if (onCooldown && moment !== 'cooldown') {
    chip = { text: `Next play in ${formatDuration(secondsLeft)}`, clock: true };
  } else if (!registered) {
    const length = formatCooldown(cooldownTime);
    chip = length ? { text: length, clock: true } : undefined;
  }

  // The tile lit on the still row: the guess waiting to be revealed (its
  // secret; the pick itself is cleared once locked in), or the one just
  // played, which the row sets against the number that was drawn.
  // The result first: the reveal still counts as in flight while the page
  // refreshes after it.
  const stillGuess = result
    ? result.guessedNumber
    : revealMode && lookup?.status === 'found'
      ? lookup.secret.guess
      : undefined;
  const showPicker = showControls && !revealMode && !resting;

  return (
    <Board
      title={headline.title}
      words={headline.words}
      label={moment === 'cooldown' ? 'Next play in' : 'Daily game'}
      headingRef={headingRef}
      moment={moment}
      streak={streak}
      aside={
        chip?.text && (
          <span className={chip.tone === 'ready' ? 'boardChip ready' : 'boardChip'}>
            {chip.clock && <ClockIcon size={13} />}
            {chip.text}
          </span>
        )
      }
      tiles={
        /* A still row when there is nothing to pick: the locked-in or played
           guess lit, or the three numbers at rest. The play button below is
           not part of this swap, so it stays the same element, with focus,
           when Lock in guess becomes Reveal guess. */
        showPicker ? (
          <div className='numberButtons' role='group' aria-label='Your guess'>
            {GUESSES.map((number, index) => (
              <button
                key={number.toString()}
                // The same name as the still row's tile (Board.tsx): to the
                // 3D scene it is one tile, pressed or not.
                data-tile={`number-${index}`}
                className={guess === number ? 'selected' : ''}
                disabled={!canPick}
                onClick={() => setGuess(number)}
                aria-pressed={guess === number}
              >
                {number.toString()}
              </button>
            ))}
          </div>
        ) : (
          <IdleTiles
            lit={stillGuess}
            drawn={result?.correctNumber}
            playing={payoff !== undefined}
          />
        )
      }
    >
      <div className='gameConsole'>
        {revealMode ? (
          /* A guess is in: where it is kept and what to do with it comes
             first, not how to pick one. */
          <p className='description'>{lockedInHint ?? 'Revealing your guess.'}</p>
        ) : resting ? (
          <p className='description'>
            {cooldownLine}
            {winReward !== undefined && ` A right guess pays ${pointsLabel(winReward)}.`}
          </p>
        ) : (
          <p className='description'>
            Pick 1–3 and lock it in, then reveal it to see if you won. Locking in
            first keeps your guess secret until the number is drawn, so playing
            takes two wallet confirmations.{' '}
            {winReward === undefined
              ? 'Guess correctly to earn points.'
              : `Guess correctly and earn ${pointsLabel(winReward)}.`}
          </p>
        )}

        {showControls && !resting && (
          <button
            className='primaryButton playButton'
            disabled={revealMode ? revealDisabled : lockDisabled}
            aria-disabled={busy || undefined}
            aria-describedby={shownTx.sendDescription}
            onClick={revealMode ? handleReveal : handleCommit}
          >
            {(revealMode ? revealTx.pending : commitTx.pending) && (
              <span className='spinner' aria-hidden='true' />
            )}
            {revealMode
              ? revealTx.pending
                ? 'Revealing...'
                : 'Reveal guess'
              : commitTx.pending
                ? 'Locking in...'
                : 'Lock in guess'}
          </button>
        )}
      </div>

      {/* Always mounted, so a message appearing here is announced. */}
      <div role='status'>
        {commitWarning && <p className='txWarning'>{commitWarning}</p>}
      </div>
      {/* Outside the live region: its countdown changes every second, which
          would have the whole region read out again each time. */}
      {commitHint && <p className='txHint'>{commitHint}</p>}
      <TxStatus
        state={shownTx.status}
        // This card's callbacks, not the ones stored by the card that sent it
        // (it may have remounted).
        onCheckAgain={() =>
          void (showingReveal
            ? revealTx.checkAgain({ onSettled: onPlayed, fromReceipt: readGameResult })
            : commitTx.checkAgain({ onSettled: onPlayed }))
        }
        checking={shownTx.checking}
        pausedHintId={shownTx.pausedHintId}
        success={
          showingReveal
            ? result && (
                <div className={`gameResult ${result.won ? 'won' : 'lost'}`}>
                  <span className='gameResultIcon'>
                    {result.won ? <CheckIcon size={18} /> : <CrossIcon size={18} />}
                  </span>
                  <div>
                    <strong>{result.won ? winText : 'Not this time'}</strong>
                    <span>
                      You guessed {result.guessedNumber.toString()}, the number was{' '}
                      {result.correctNumber.toString()}.
                    </span>
                  </div>
                </div>
              )
            : 'Your guess is locked in. Reveal it to see if you won.'
        }
      />
    </Board>
  );
}
