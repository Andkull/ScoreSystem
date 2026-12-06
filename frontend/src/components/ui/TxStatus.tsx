import { useEffect, useRef, type ReactNode } from 'react';
import type { Hash } from 'viem';
import type { TxState } from '../../hooks/useTransaction';
import { shortenAddress } from '../../utils/format';

function assertNever(value: never): never {
  throw new Error(`Unhandled transaction phase: ${JSON.stringify(value)}`);
}

type TxStatusProps = {
  state: TxState<unknown>;
  // What a confirmed write did, in the card's words. Text is shown as a
  // success line; any other node (e.g. the game result) is shown as is.
  success?: ReactNode;
  // For an unconfirmed write: look its receipt up again (useTransaction).
  onCheckAgain?: () => void;
  checking?: boolean;
  // id for the "sending is paused" hint, which the card's send button names
  // in aria-describedby while the write is unconfirmed (useTransaction).
  pausedHintId?: string;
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
  pausedHintId,
}: TxStatusProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const wasUnconfirmed = useRef(false);

  // When a check resolves, Check again unmounts and focus would drop to the
  // page: move it to the outcome instead, unless the user is elsewhere.
  useEffect(() => {
    const unconfirmed = state.phase === 'unconfirmed';
    if (wasUnconfirmed.current && !unconfirmed) {
      const active = document.activeElement;
      if (!active || active === document.body) boxRef.current?.focus();
    }
    wasUnconfirmed.current = unconfirmed;
  }, [state.phase]);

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
          <p id={pausedHintId} className='txHint'>
            Sending again is paused so it isn't sent twice.
          </p>
          {state.failedChecks !== undefined && (
            // Keyed on the count: a new node, so the atomic region announces
            // each failed check even though the text is the same.
            <p key={state.failedChecks} className='txHint'>
              Still not confirmed. Check again in a moment. If your wallet
              shows it was cancelled or replaced, reload the page. Check your
              wallet's activity before sending it again: it may still go
              through.
            </p>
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
    default:
      // A new phase must be handled here, not render nothing.
      assertNever(state);
  }

  return (
    <div ref={boxRef} className='txStatus' tabIndex={-1}>
      <div role='status' aria-live='polite' aria-atomic='true'>
        {polite}
      </div>
      <div aria-live='assertive' aria-atomic='true'>
        {assertive}
      </div>
      {hash && <TxHash hash={hash} />}
      {state.phase === 'unconfirmed' && onCheckAgain && (
        // aria-disabled rather than disabled while busy, so keyboard focus
        // stays on the button (same pattern as Retry in BodyComponent).
        <button
          type='button'
          className='secondaryButton'
          aria-disabled={checking || undefined}
          aria-busy={checking || undefined}
          onClick={() => {
            if (!checking) onCheckAgain();
          }}
        >
          {checking && <span className='spinner' aria-hidden='true' />}
          {checking ? 'Checking...' : 'Check again'}
        </button>
      )}
    </div>
  );
}
