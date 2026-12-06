import { useState } from 'react';
import type { Address } from 'viem';
import {
  playGame,
  readGameResult,
  type GameResult,
  type PlayerData,
} from '../../blockchain/contractFunctions';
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

export function GameComponent({
  address,
  player,
  cooldownTime,
  winReward,
  onPlayed,
}: GameProps) {
  const [guess, setGuess] = useState<bigint>();
  const playTx = useTransaction<GameResult>(writeKey(address, 'play'));
  // From the confirmed transaction's GamePlayed event.
  const result =
    playTx.status.phase === 'confirmed' ? playTx.status.result : undefined;
  const now = useNow();

  const registered = player?.registered ?? false;
  // The contract's nextPlayAt (0 = no cooldown); only the countdown is local.
  const nextPlayAt = player?.nextPlayAt ?? 0n;
  const secondsLeft = Math.max(0, Number(nextPlayAt) - Math.floor(now / 1000));
  const onCooldown = secondsLeft > 0;
  const ready = registered && !onCooldown;
  const canPlay = ready && playTx.canRun;
  // Busy (a write in flight or unconfirmed): aria-disabled rather than
  // disabled, so keyboard focus stays on the button; `disabled` is for
  // invalid input only.
  const busy = !playTx.canRun;

  const badgeText = ready
    ? 'Ready to play'
    : onCooldown
      ? `Next play in ${formatDuration(secondsLeft)}`
      : formatCooldown(cooldownTime);

  const winText =
    winReward === undefined ? 'You won!' : `You won! +${pointsLabel(winReward)}`;

  async function handlePlay() {
    if (!canPlay || guess === undefined) return;
    const outcome = await playTx.run(
      (tx) => playGame(address, guess, tx.onSubmitted),
      onPlayed,
      readGameResult,
    );
    if (outcome) setGuess(undefined);
  }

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

      <div className='gameControls'>
        <div className='numberButtons'>
          {GUESSES.map((number) => (
            <button
              key={number.toString()}
              className={guess === number ? 'selected' : ''}
              disabled={!canPlay}
              onClick={() => setGuess(number)}
              aria-pressed={guess === number}
            >
              {number.toString()}
            </button>
          ))}
        </div>

        <button
          className='primaryButton playButton'
          disabled={!ready || guess === undefined}
          aria-disabled={busy || undefined}
          aria-describedby={playTx.sendDescription}
          onClick={handlePlay}
        >
          {playTx.pending && <span className='spinner' aria-hidden='true' />}
          {playTx.pending ? 'Playing...' : 'Play Game'}
        </button>
      </div>

      {!address && <p className='txHint'>Connect your wallet to play.</p>}
      {address && player && !registered && (
        <p className='txHint'>Register in your profile to play.</p>
      )}
      {canPlay && guess === undefined && !result && (
        <p className='txHint'>Choose a number, then press Play Game.</p>
      )}
      <TxStatus
        state={playTx.status}
        // This card's callbacks, not the ones stored by the card that sent it
        // (it may have remounted).
        onCheckAgain={() =>
          void playTx.checkAgain({ onSettled: onPlayed, fromReceipt: readGameResult })
        }
        checking={playTx.checking}
        pausedHintId={playTx.pausedHintId}
        success={
          result && (
            <div className={`gameResult ${result.won ? 'won' : 'lost'}`}>
              <span className='gameResultIcon'>
                {result.won ? <CheckIcon size={18} /> : <CrossIcon size={18} />}
              </span>
              <div>
                <strong>
                  {result.won ? winText : 'Not this time'}
                </strong>
                <span>
                  You guessed {result.guessedNumber.toString()}, the number was{' '}
                  {result.correctNumber.toString()}.
                </span>
              </div>
            </div>
          )
        }
      />
    </div>
  );
}
