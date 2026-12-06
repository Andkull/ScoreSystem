import { useLayoutEffect, useRef, type ReactNode } from 'react';
import type { Hash } from 'viem';
import type { TxState } from '../../hooks/useTransaction';
import { shortenAddress } from '../../utils/format';

function isSettled(phase: TxState<unknown>['phase']): boolean {
  return (
    phase === 'confirmed' ||
    phase === 'failed' ||
    phase === 'rejected' ||
    phase === 'unreadable'
  );
}

// No focus, or focus on a control that can no longer be used (browsers keep
// focus on a button that becomes disabled, but it can't be acted on).
function focusWasLost(active: Element | null): boolean {
  if (!active || active === document.body) return true;
  return active instanceof HTMLElement && active.matches(':disabled');
}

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

// Short form to read; the full hash is visually hidden, for assistive tech
// (read once: no title repeating it) and is what gets copied (the short form
// can't be selected).
function TxHash({ hash }: { hash: Hash }) {
  return (
    <p className='txHint txHashLine'>
      Transaction{' '}
      <code className='txHash'>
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
  const shownPhase = useRef(state.phase);
  // An outcome already on screen when this mounted never takes focus.
  const focusHandled = useRef(true);
  // Where focus was when the outcome showed (usually the send button).
  const focusOrigin = useRef<Element | null>(null);

  // Once a write settles, the control that sent it often goes away: Check
  // again unmounts, a card's send button unmounts or is disabled (registered,
  // owned, form cleared). Focus would drop to the page, so move it to the
  // outcome instead, once per outcome, and only when the control that had
  // focus as the outcome showed is lost, never from wherever the user went
  // since. Runs after every render, because that control may be disabled or
  // removed only once the refresh after the write lands, however long that
  // takes. A layout effect, so focus moves in the same commit.
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (shownPhase.current !== state.phase) {
      shownPhase.current = state.phase;
      focusHandled.current = !isSettled(state.phase);
      // Already lost as the outcome showed: no control to wait for.
      focusOrigin.current = focusWasLost(active) ? null : active;
    }
    if (focusHandled.current) return;
    const origin = focusOrigin.current;
    let lost: boolean;
    if (!origin) lost = true;
    else if (active === origin) lost = focusWasLost(active); // disabled since
    else if (focusWasLost(active) && !origin.isConnected) lost = true; // removed
    else {
      // The user moved focus elsewhere: leave it there for good.
      focusHandled.current = true;
      return;
    }
    if (lost) {
      boxRef.current?.focus();
      focusHandled.current = true;
    }
  });

  let polite: ReactNode = null;
  let assertive: ReactNode = null;
  let hash: Hash | undefined;

  switch (state.phase) {
    case 'idle':
      break;
    case 'wallet':
      polite = (
        <p className='txHint'>Confirm the transaction in your wallet.</p>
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
              Still not confirmed. Check your wallet, then Check again. If
              your wallet shows it was cancelled or dropped, reload the page
              to send again.
            </p>
          )}
        </>
      );
      hash = state.hash;
      break;
    case 'unreadable':
      polite = (
        <>
          <p className='txWarning'>{state.message}</p>
          {state.refreshFailed && (
            <p className='txWarning'>
              The page couldn't refresh either. Reload to see the latest data.
            </p>
          )}
        </>
      );
      hash = state.hash;
      break;
    case 'rejected':
      // The user's choice, not an error: neutral, not red.
      polite = <p className='txHint'>{state.message}</p>;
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
