import { useMemo, useState } from 'react';
import { zeroHash, type Address, type Hex } from 'viem';
import {
  commitGuess,
  readGameResult,
  revealGuess,
  type GameResult,
  type PlayerData,
} from '../../blockchain/contractFunctions';
import { appSecretScope, findCommitSecret } from '../../blockchain/commitSecrets';
import { useNow } from '../../hooks/useNow';
import { writeKey } from '../../blockchain/pendingWrites';
import { useTransaction } from '../../hooks/useTransaction';
import { CardHeading } from '../ui/CardHeading';
import { TxStatus } from '../ui/TxStatus';
import { CheckIcon, ClockIcon, CrossIcon, DiceIcon } from '../ui/Icons';

type GameProps = {
  address?: Address;
  player?: PlayerData;
  cooldownTime?: bigint;
  winReward?: bigint;
  // The chain's latest block while a commit is pending (usePlayerData), for
  // the reveal window countdown. Undefined until read.
  latestBlock?: bigint;
  onPlayed: () => Promise<void>;
};

const GUESSES = [1n, 2n, 3n];

function formatDuration(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}h ${minutes}m ${seconds}s`
    : `${minutes}m ${seconds}s`;
}

function pointsLabel(amount: bigint) {
  return `${amount.toString()} ${amount === 1n ? 'point' : 'points'}`;
}

// Undefined until the config loads: a bare "Cooldown" chip would read as
// "you're on cooldown", so the badge is left out instead.
function formatCooldown(cooldownTime?: bigint) {
  if (cooldownTime === undefined) return undefined;
  if (cooldownTime === 0n) return 'No cooldown';
  const seconds = Number(cooldownTime);
  return seconds % 3600 === 0
    ? `${seconds / 3600}h cooldown`
    : `${formatDuration(seconds)} cooldown`;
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
}: GameProps) {
  const [guess, setGuess] = useState<bigint>();
  const commitTx = useTransaction<Hex>(writeKey(address, 'commit'));
  const revealTx = useTransaction<GameResult>(writeKey(address, 'reveal'));
  const now = useNow();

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
  const secret = useMemo(
    () =>
      address && committed
        ? findCommitSecret(appSecretScope(address), commitHash)
        : undefined,
    [address, committed, commitHash],
  );
  // The contract's flag, or the chain already past the window (the flag is
  // only as fresh as the last player read).
  const expired =
    committed &&
    (player?.commitExpired === true ||
      (latestBlock !== undefined && player !== undefined && latestBlock > player.revealDeadlineBlock));
  const revealable = committed && !expired && secret !== undefined;
  // Only a countdown: Reveal is never held back on it (right after the
  // commit, the reveal mines in the next block).
  const blocksLeft =
    latestBlock === undefined || player === undefined
      ? undefined
      : player.revealDeadlineBlock > latestBlock
        ? player.revealDeadlineBlock - latestBlock
        : 0n;

  // A reveal in flight, or mined while the player still shows its commit:
  // only its outcome is shown.
  const revealSettling = revealTx.pending || (revealMined && committed);
  // A mined commit the page couldn't refresh after: the player on screen
  // doesn't show it, so a new commit would forfeit it unseen.
  const commitStale =
    (commitTx.status.phase === 'confirmed' || commitTx.status.phase === 'unreadable') &&
    commitTx.status.refreshFailed === true;

  // Commit and reveal are one play: neither starts while the other runs or
  // is unconfirmed.
  const bothIdle = commitTx.canRun && revealTx.canRun;
  const canPick = ready && bothIdle && !commitStale && !revealable && !revealSettling;
  const canCommit = canPick && guess !== undefined;
  const canReveal = revealable && bothIdle && !revealSettling;
  // Busy: aria-disabled rather than disabled, so keyboard focus stays on the
  // button; `disabled` is for what the player can't do yet.
  const busy = !bothIdle;

  const revealMode = revealTx.pending || (revealable && !revealSettling);
  const showControls = !(revealMined && committed);
  // The one status area shows the write in progress or last settled; an
  // unconfirmed commit wins, since it is what blocks sending.
  const shownTx =
    commitTx.status.phase !== 'unconfirmed' && revealTx.status.phase !== 'idle'
      ? revealTx
      : commitTx;
  const showingReveal = shownTx === revealTx;

  const badgeText = ready
    ? 'Ready to play'
    : onCooldown
      ? `Next play in ${formatDuration(secondsLeft)}`
      : formatCooldown(cooldownTime);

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
    if (!canReveal || !secret) return;
    commitTx.reset();
    await revealTx.run(
      (tx) => revealGuess(address, secret, tx.onSubmitted),
      onPlayed,
      readGameResult,
    );
  }

  // Why the on-chain commit can't be revealed here, if it can't.
  const forfeited =
    committed && !revealSettling && !revealable
      ? expired
        ? 'The reveal window (256 blocks) passed, so this guess counts as a loss.'
        : secret === undefined
          ? "This guess was locked in on another device or before this site's data was cleared, so it can't be revealed here. It counts as a loss."
          : undefined
      : undefined;

  const lockedInHint =
    revealable && secret
      ? `Your guess ${secret.guess.toString()} is locked in.${
          blocksLeft === undefined
            ? ''
            : ` ${blocksLeft.toString()} ${blocksLeft === 1n ? 'block' : 'blocks'} left to reveal it.`
        }`
      : undefined;

  return (
    <div className='card gameCard'>
      <CardHeading
        icon={<DiceIcon />}
        label='DAILY GAME'
        title='Guess the Number'
        aside={
          badgeText && (
            <span className={`badge ${ready ? 'ready' : ''}`}>
              <ClockIcon size={13} />
              {badgeText}
            </span>
          )
        }
      />

      <p className='description'>
        Pick a number between 1 and 3.{' '}
        {winReward === undefined
          ? 'Guess correctly to earn points.'
          : `Guess correctly and earn ${pointsLabel(winReward)}.`}
      </p>

      {showControls && (
        <div className='gameControls'>
          {/* Left out, not swapped, in reveal mode: the button below stays
              the same element, so focus stays on it when Lock in guess
              becomes Reveal guess. */}
          {!revealMode && (
            <div className='numberButtons'>
              {GUESSES.map((number) => (
                <button
                  key={number.toString()}
                  className={guess === number ? 'selected' : ''}
                  disabled={!canPick}
                  onClick={() => setGuess(number)}
                  aria-pressed={guess === number}
                >
                  {number.toString()}
                </button>
              ))}
            </div>
          )}

          <button
            className='primaryButton playButton'
            disabled={
              revealMode ? !revealable && !revealTx.pending : !ready || guess === undefined || commitStale
            }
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
        </div>
      )}

      {!address && <p className='txHint'>Connect your wallet to play.</p>}
      {address && player && !registered && (
        <p className='txHint'>Register in your profile to play.</p>
      )}
      {lockedInHint && !revealTx.pending && <p className='txHint'>{lockedInHint}</p>}
      {forfeited && (
        <>
          <p className='txWarning'>{forfeited}</p>
          <p className='txHint'>
            {onCooldown
              ? `You can play again in ${formatDuration(secondsLeft)}.`
              : 'You can play again now. Locking in a new guess replaces the earlier one.'}
          </p>
        </>
      )}
      {canPick && guess === undefined && !result && (
        <p className='txHint'>Choose a number, then press Lock in guess.</p>
      )}
      {showControls && !revealMode && ready && (
        <p className='txHint'>
          Your guess is saved in this browser until you reveal it. Clearing
          site data before then forfeits the play.
        </p>
      )}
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
    </div>
  );
}
