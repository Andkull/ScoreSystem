import type { ReactNode } from 'react';
import type { TxState } from '../../hooks/useTransaction';

type TxStatusProps = {
  state: TxState<unknown>;
  // What a confirmed write did, in the card's words. Text is shown as a
  // success line; any other node (e.g. the game result) is shown as is.
  success?: ReactNode;
};

// The one presentation of a write's lifecycle, used by every card. Both live
// regions stay mounted so screen readers announce changes: progress, success
// and user-caused outcomes politely, failures assertively. The full hash sits
// outside both, so it is readable and copyable but never read out on change.
export function TxStatus({ state, success }: TxStatusProps) {
  let polite: ReactNode = null;
  let assertive: ReactNode = null;
  let hash: string | undefined;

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
      {hash && (
        <p className='txHint txHashLine'>
          Transaction <code className='txHash'>{hash}</code>
        </p>
      )}
    </>
  );
}
