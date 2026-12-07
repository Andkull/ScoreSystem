import { useState } from 'react';
import type { Address } from 'viem';
import { buyTshirt, type PlayerData } from '../../blockchain/contractFunctions';
import { writeKey } from '../../blockchain/pendingWrites';
import { useTransaction } from '../../hooks/useTransaction';
import { CardHeading } from '../ui/CardHeading';
import { CheckIcon, ShirtIcon } from '../ui/Icons';
import { TxStatus } from '../ui/TxStatus';
import { PrizeTiles, type PrizeState } from './PrizeTiles';

type RewardProps = {
  address?: Address;
  player?: PlayerData;
  tshirtCost?: bigint;
  onPurchased: () => Promise<void>;
};

export function RewardComponent({
  address,
  player,
  tshirtCost,
  onPurchased,
}: RewardProps) {
  const buyTx = useTransaction(writeKey(address, 'tshirt'));

  const registered = player?.registered ?? false;
  const owned = player?.wonTshirt ?? false;
  const score = player?.score ?? 0n;
  const costText = tshirtCost?.toString() ?? '...';

  const pointsNeeded =
    tshirtCost !== undefined && score < tshirtCost ? tshirtCost - score : 0n;
  const progressPercent =
    tshirtCost && tshirtCost > 0n
      ? Math.min(100, Number((score * 100n) / tshirtCost))
      : 0;

  const eligible =
    registered && !owned && tshirtCost !== undefined && pointsNeeded === 0n;
  // Busy (a write in flight or unconfirmed): aria-disabled rather than
  // disabled, so keyboard focus stays on the button; `disabled` is for
  // invalid input only.
  const busy = !buyTx.canRun;
  // No button for what can't be done: below the cost the card shows progress
  // only, and once owned the card's title and tick say so. It stays while its own write is in flight or
  // unconfirmed, so focus and the status keep their place.
  // Not after a confirmed claim, even when the read after it failed and the
  // player still looks unclaimed: a second claim would only revert.
  const confirmed = buyTx.status.phase === 'confirmed';
  const showButton =
    (eligible && !confirmed) || buyTx.pending || buyTx.status.phase === 'unconfirmed';

  // The claim is on the chain: read from the confirmed write as well as from
  // the player, so the prize shows even when the refresh after it failed.
  const claimed = owned || confirmed;
  const prize: PrizeState = claimed ? 'claimed' : eligible ? 'unlocked' : 'locked';

  // The reveal plays for a confirmation that arrives while this account is
  // on screen: never for one already there (a remount, or another account,
  // finds a stored outcome), and never before, as sending is not claiming.
  // Adjusted during render, so it starts in the same commit as the
  // confirmation.
  const [seen, setSeen] = useState({ address, confirmed });
  const [reveal, setReveal] = useState(false);
  if (seen.address !== address || seen.confirmed !== confirmed) {
    setSeen({ address, confirmed });
    setReveal(seen.address === address && confirmed);
  }

  async function handleBuy() {
    if (!eligible || busy || confirmed) return;
    await buyTx.run((tx) => buyTshirt(address, tx.onSubmitted), onPurchased);
  }

  return (
    <div className={`card rewardCard ${claimed ? 'owned' : ''}`}>
      <CardHeading
        icon={claimed ? <CheckIcon /> : <ShirtIcon />}
        label='REWARD'
        title={claimed ? 'T-shirt claimed' : eligible ? 'T-shirt unlocked' : 'Claim a T-shirt'}
      />

      <p className='description'>
        {claimed
          ? 'The T-shirt is yours. Thanks for playing!'
          : eligible
            ? `You have the points. Claim the T-shirt for ${costText} of them.`
            : `Claim the T-shirt for ${costText} points.`}
      </p>

      {registered && (
        <PrizeTiles state={prize} progress={progressPercent / 100} reveal={reveal} />
      )}

      {registered && !claimed && tshirtCost !== undefined && (
        <div className='rewardProgress'>
          <div className='rewardProgressHeader'>
            <span>
              <strong>{score.toString()}</strong> / {costText} points
            </span>
            <span>
              {pointsNeeded > 0n
                ? `${pointsNeeded.toString()} to go`
                : 'Unlocked'}
            </span>
          </div>
          <div
            className='rewardProgressBar'
            role='progressbar'
            aria-label='Points towards the T-shirt'
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressPercent}
          >
            <div style={{ width: `${progressPercent}%` }} />
          </div>
        </div>
      )}

      <TxStatus
        state={buyTx.status}
        onCheckAgain={() => void buyTx.checkAgain({ onSettled: onPurchased })}
        checking={buyTx.checking}
        pausedHintId={buyTx.pausedHintId}
        success={`T-shirt claimed! ${costText} points spent.`}
      />

      {showButton && (
        <div className='rewardBottom'>
          <button
            className='primaryButton'
            disabled={!eligible}
            aria-disabled={busy || undefined}
            aria-describedby={buyTx.sendDescription}
            onClick={handleBuy}
          >
            {buyTx.pending && <span className='spinner' aria-hidden='true' />}
            {buyTx.pending ? 'Claiming...' : 'Claim T-shirt'}
          </button>
        </div>
      )}

    </div>
  );
}
