import type { ReactNode } from 'react';
import type { Hash } from 'viem';
import type { TxState } from '../../hooks/useTransaction';
import { shortenAddress } from '../../utils/format';

type TxStatusProps = {
  state: TxState<unknown>;
  // What a confirmed write did, in the card's words. Text is shown as a
  // success line; any other node (e.g. the game result) is shown as is.
  success?: ReactNode;
  // For an unconfirmed write: look its receipt up again (useTransaction).
  onCheckAgain?: () => void;
  checking?: boolean;
};

// Short form to read; the full hash is in the title, for assistive tech, and
// is what gets copied (the short form can't be selected).
function TxHash({ hash }: { hash: Hash }) {
  return (
    <p className='txHint txHashLine'>
      Transaction{' '}
      <code className='txHash' title={hash}>
        <span className='txHashShort' aria-hidden='true'>
          {shortenAddress(hash)}
        </span>
        <span className='visuallyHidden'>{hash}</span>
      </code>
    </p>
  );
}

// The one presentation of a write's lifecycle, used by every card. Both live
// regions stay mounted so screen readers announce changes: progress, success
// and user-caused outcomes politely, failures assertively. The full hash sits
// outside both, so it is readable and copyable but never read out on change.
export function TxStatus({
  state,
  success,
  onCheckAgain,
  checking = false,
}: TxStatusProps) {
  let polite: ReactNode = null;
  let assertive: ReactNode = null;
  let hash: Hash | undefined;

  switch (state.phase) {
    case 'idle':
      break;
    case 'wallet':
      polite = (
        <p className='txHint'>Confirm the transaction in your wallet...</p>
      );
      break;
    case 'pending':
      polite = <p className='txHint'>Waiting for confirmation...</p>;
      hash = state.hash;
      break;
    case 'confirmed':
      polite = (
        <>
          {success === undefined || typeof success === 'string' ? (
            <p className='fieldOk txSuccess'>
              {success ?? 'Transaction confirmed.'}
            </p>
          ) : (
            success
          )}
          {state.refreshFailed && (
            <p className='txWarning'>
              Confirmed, but the page couldn't refresh. Reload to see the
              latest data.
            </p>
          )}
        </>
      );
      break;
    case 'unconfirmed':
      polite = (
        <>
          <p className='txWarning'>{state.message}</p>
          <p className='txHint'>
            Sending again is paused so it isn't sent twice.
          </p>
          {state.stillUnconfirmed && (
            <p className='txHint'>Still not confirmed. Try again in a moment.</p>
          )}
        </>
      );
      hash = state.hash;
      break;
    case 'unreadable':
      polite = <p className='txWarning'>{state.message}</p>;
      hash = state.hash;
      break;
    case 'rejected':
      polite = <p className='txError'>{state.message}</p>;
      break;
    case 'failed':
      assertive = <p className='txError'>{state.message}</p>;
      hash = state.hash;
      break;
  }

  return (
    <>
      <div role='status' aria-live='polite' aria-atomic='true'>
        {polite}
      </div>
      <div aria-live='assertive' aria-atomic='true'>
        {assertive}
      </div>
      {hash && <TxHash hash={hash} />}
      {state.phase === 'unconfirmed' && onCheckAgain && (
        <button
          type='button'
          className='secondaryButton'
          disabled={checking}
          onClick={onCheckAgain}
        >
          {checking ? 'Checking...' : 'Check again'}
        </button>
      )}
    </>
  );
}
