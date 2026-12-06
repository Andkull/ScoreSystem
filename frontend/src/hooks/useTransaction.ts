import { useRef, useState } from "react";
import type { Hash } from "viem";
import { getErrorMessage, isUserRejection } from "../blockchain/errors";
import {
  ReceiptUnavailableError,
  ResultUnreadableError,
} from "../blockchain/txErrors";

// The lifecycle every contract write goes through, shown the same way on every
// card by TxStatus:
//   idle → wallet (simulating, then waiting for the wallet prompt)
//        → pending (sent, waiting for the receipt)
//        → confirmed | failed | rejected | unconfirmed | unreadable
// A write can fail before it is sent (a simulated revert), so `failed` only
// has a hash when the transaction made it on chain. `unconfirmed` (receipt
// unavailable) and `unreadable` (mined, result unreadable) are not failures:
// the transaction may have gone through, so they must not invite a retry.
export type TxState<T> =
  | { phase: "idle" }
  | { phase: "wallet" }
  | { phase: "pending"; hash: Hash }
  | { phase: "confirmed"; hash?: Hash; result: T; refreshFailed?: true }
  | { phase: "failed"; hash?: Hash; message: string }
  | { phase: "rejected"; message: string }
  | { phase: "unconfirmed"; hash: Hash; message: string }
  | { phase: "unreadable"; hash: Hash; message: string };

// Handed to the action so it can report the hash once the wallet has sent it.
export type TxContext = { onSubmitted: (hash: Hash) => void };

const IDLE = { phase: "idle" } as const;

function isSettled<T>(state: TxState<T>): boolean {
  return state.phase !== "idle" && state.phase !== "wallet" && state.phase !== "pending";
}

function failureState<T>(err: unknown, hash: Hash | undefined): TxState<T> {
  if (isUserRejection(err)) {
    // User-caused: worth a trace, not an error.
    console.warn(err);
    return { phase: "rejected", message: getErrorMessage(err) };
  }
  if (err instanceof ReceiptUnavailableError) {
    console.error(err);
    return { phase: "unconfirmed", hash: err.hash, message: err.message };
  }
  if (err instanceof ResultUnreadableError) {
    console.error("Transaction result unreadable", err.hash, err);
    return { phase: "unreadable", hash: err.hash, message: err.message };
  }
  console.error(err);
  const message = getErrorMessage(err);
  return hash === undefined
    ? { phase: "failed", message }
    : { phase: "failed", hash, message };
}

// Tracks one kind of contract write. `pending` is true from the wallet prompt
// until the data refresh after it has finished, so buttons don't re-enable
// while the page still shows pre-transaction data. `status` moves to its
// outcome as soon as the write settles.
export function useTransaction<T = unknown>() {
  const [status, setStatus] = useState<TxState<T>>(IDLE);
  const [pending, setPending] = useState(false);
  // Set synchronously, so a second run() in the same tick (a double click
  // before the button re-renders disabled) is refused.
  const inFlight = useRef(false);

  // Resolves to the action's result, or undefined if it failed or another run
  // is still in flight (then nothing is sent). `onSettled` (typically a data
  // refresh) runs after either outcome; its own failure is logged and never
  // changes the outcome or leaves `pending` stuck.
  async function run(
    action: (tx: TxContext) => Promise<T>,
    onSettled?: () => Promise<void>,
  ): Promise<T | undefined> {
    if (inFlight.current) return undefined;
    inFlight.current = true;

    let hash: Hash | undefined;
    let settled = false;
    setPending(true);
    setStatus({ phase: "wallet" });
    let confirmed = false;
    try {
      const result = await action({
        onSubmitted(submitted) {
          // A late report can't overwrite this run's outcome or a newer run.
          if (settled) return;
          hash = submitted;
          setStatus({ phase: "pending", hash: submitted });
        },
      });
      settled = true;
      confirmed = true;
      setStatus(
        hash === undefined
          ? { phase: "confirmed", result }
          : { phase: "confirmed", hash, result },
      );
      return result;
    } catch (err) {
      settled = true;
      setStatus(failureState<T>(err, hash));
      return undefined;
    } finally {
      try {
        if (onSettled) await onSettled();
      } catch (refreshError) {
        console.error("Refresh after transaction failed", refreshError);
        if (confirmed) {
          // Only if the outcome is still shown (not dismissed by reset()).
          setStatus((current) =>
            current.phase === "confirmed"
              ? { ...current, refreshFailed: true }
              : current,
          );
        }
      } finally {
        inFlight.current = false;
        setPending(false);
      }
    }
  }

  // Dismisses a settled outcome, e.g. when the user edits the form again,
  // even while the refresh after it runs. Never clears a write in flight.
  function reset() {
    setStatus((current) => (isSettled(current) ? IDLE : current));
  }

  return { run, status, pending, reset };
}
