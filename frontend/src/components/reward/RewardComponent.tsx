import type { Address } from 'viem';
import { buyTshirt, type PlayerData } from '../../blockchain/contractFunctions';
import { writeKey } from '../../blockchain/pendingWrites';
import { useTransaction } from '../../hooks/useTransaction';
import { CardHeading } from '../ui/CardHeading';
import { CheckIcon, ShirtIcon } from '../ui/Icons';
import { TxStatus } from '../ui/TxStatus';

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
  const showButton = eligible || buyTx.pending || buyTx.status.phase === 'unconfirmed';

  async function handleBuy() {
    if (!eligible || busy) return;
    await buyTx.run((tx) => buyTshirt(address, tx.onSubmitted), onPurchased);
  }

  return (
    <div className={`card rewardCard ${owned ? 'owned' : ''}`}>
      <CardHeading
        icon={owned ? <CheckIcon /> : <ShirtIcon />}
        label='REWARD'
        title={owned ? 'T-shirt claimed' : 'Win a T-shirt'}
      />

      <p className='description'>
        {owned
          ? 'The exclusive T-shirt is yours. Thanks for playing!'
          : `Redeem ${costText} points for your exclusive T-shirt.`}
      </p>

      {registered && !owned && tshirtCost !== undefined && (
        <div className='rewardProgress'>
          <div className='rewardProgressHeader'>
            <span>
              <strong>{score.toString()}</strong> / {costText} points
            </span>
            <span>
              {pointsNeeded > 0n
                ? `${pointsNeeded.toString()} to go`
                : 'Ready to redeem'}
            </span>
          </div>
          <div
            className='rewardProgressBar'
            role='progressbar'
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
            {buyTx.pending ? 'Buying...' : 'Buy T-shirt'}
          </button>
        </div>
      )}

    </div>
  );
}
