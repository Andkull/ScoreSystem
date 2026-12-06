import type { ReactNode } from 'react';
import type { Hash } from 'viem';
import type { TxState } from '../../hooks/useTransaction';
import { shortenAddress } from '../../utils/format';

type TxStatusProps = {
  state: TxState<unknown>;
  // What a confirmed write did, in the card's words. Text is shown as a
  // success line; any other node (e.g. the game result) is shown as is.
  success?: ReactNode;
};

function TxHash({ hash }: { hash: Hash }) {
  return (
    <>
      {' '}
      <span title={hash}>Transaction {shortenAddress(hash)}</span>
    </>
  );
}

// The one presentation of a write's lifecycle, used by every card. Both live
// regions stay mounted so screen readers announce changes: progress and
// success politely, failures assertively.
export function TxStatus({ state, success }: TxStatusProps) {
  let progress: ReactNode = null;
  let failure: ReactNode = null;

  switch (state.phase) {
    case 'idle':
      break;
    case 'wallet':
      progress = (
        <p className='txHint'>Confirm the transaction in your wallet...</p>
      );
      break;
    case 'pending':
      progress = (
        <p className='txHint'>
          Waiting for confirmation...
          <TxHash hash={state.hash} />
        </p>
      );
      break;
    case 'confirmed':
      progress =
        success === undefined || typeof success === 'string' ? (
          <p className='fieldOk txSuccess'>
            {success ?? 'Transaction confirmed.'}
          </p>
        ) : (
          success
        );
      break;
    case 'failed':
      failure = (
        <p className='txError'>
          {state.message}
          {state.hash && <TxHash hash={state.hash} />}
        </p>
      );
      break;
    case 'rejected':
      failure = <p className='txError'>{state.message}</p>;
      break;
  }

  return (
    <>
      <div role='status' aria-live='polite' aria-atomic='true'>
        {progress}
      </div>
      <div aria-live='assertive' aria-atomic='true'>
        {failure}
      </div>
    </>
  );
}
