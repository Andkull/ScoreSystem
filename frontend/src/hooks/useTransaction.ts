import { useRef, useState } from "react";
import type { Hash, TransactionReceipt } from "viem";
import { findTransactionReceipt } from "../blockchain/contractFunctions";
import { getErrorMessage, isUserRejection } from "../blockchain/errors";
import {
  ReceiptUnavailableError,
  ResultUnreadableError,
  TransactionReplacedError,
  TransactionRevertedError,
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
// `unconfirmed` blocks sending until "Check again" resolves it.
// A confirmed `result` is missing only when "Check again" confirmed a write
// whose run gave no `fromReceipt`; cards then show the default success copy.
export type TxState<T> =
  | { phase: "idle" }
  | { phase: "wallet" }
  | { phase: "pending"; hash: Hash }
  | { phase: "confirmed"; hash?: Hash; result?: T; refreshFailed?: true }
  | { phase: "failed"; hash?: Hash; message: string }
  | { phase: "rejected"; message: string }
  | { phase: "unconfirmed"; hash: Hash; message: string; stillUnconfirmed?: true }
  | { phase: "unreadable"; hash: Hash; message: string };

// Handed to the action so it can report the hash once the wallet has sent it.
export type TxContext = { onSubmitted: (hash: Hash) => void };

// What "Check again" needs to finish an unconfirmed write like run() would.
type Unconfirmed<T> = {
  hash: Hash;
  onSettled?: () => Promise<void>;
  fromReceipt?: (receipt: TransactionReceipt) => T;
};

const IDLE = { phase: "idle" } as const;

// Outcomes reset() may dismiss. Not `unconfirmed`: the write may still land,
// so editing the form must not re-enable sending.
function isDismissable<T>(state: TxState<T>): boolean {
  return (
    state.phase === "confirmed" ||
    state.phase === "failed" ||
    state.phase === "rejected" ||
    state.phase === "unreadable"
  );
}

function failureState<T>(err: unknown, trackedHash: Hash | undefined): TxState<T> {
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
  // These carry their hash, even if the writer never reported it.
  const hash =
    err instanceof TransactionRevertedError || err instanceof TransactionReplacedError
      ? err.hash
      : trackedHash;
  return hash === undefined
    ? { phase: "failed", message }
    : { phase: "failed", hash, message };
}

function markStillUnconfirmed<T>(current: TxState<T>): TxState<T> {
  return current.phase === "unconfirmed"
    ? { ...current, stillUnconfirmed: true }
    : current;
}

// Tracks one kind of contract write. `pending` is true from the wallet prompt
// until the data refresh after it has finished, so buttons don't re-enable
// while the page still shows pre-transaction data. `status` moves to its
// outcome as soon as the write settles. Cards gate sending on `canRun`.
export function useTransaction<T = unknown>() {
  const [status, setStatus] = useState<TxState<T>>(IDLE);
  const [pending, setPending] = useState(false);
  const [checking, setChecking] = useState(false);
  // Set synchronously, so a second run() or checkAgain() in the same tick (a
  // double click before the button re-renders disabled) is refused.
  const inFlight = useRef(false);
  const unconfirmed = useRef<Unconfirmed<T> | null>(null);

  // Runs `onSettled` (a data refresh); its failure is logged and, after a
  // confirmed write, shown, but never changes the outcome.
  async function refreshAfter(
    onSettled: (() => Promise<void>) | undefined,
    confirmed: boolean,
  ) {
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
    }
  }

  // Resolves to the action's result, or undefined if it failed, or if another
  // run is in flight or the last write is unconfirmed (then nothing is sent).
  // `onSettled` runs after either outcome. `fromReceipt` rebuilds the result
  // from a mined receipt, for "Check again" after a receipt wait failed.
  async function run(
    action: (tx: TxContext) => Promise<T>,
    onSettled?: () => Promise<void>,
    fromReceipt?: (receipt: TransactionReceipt) => T,
  ): Promise<T | undefined> {
    if (inFlight.current || unconfirmed.current) return undefined;
    inFlight.current = true;

    let hash: Hash | undefined;
    let settled = false;
    let confirmed = false;
    setPending(true);
    setStatus({ phase: "wallet" });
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
      const next = failureState<T>(err, hash);
      if (next.phase === "unconfirmed") {
        unconfirmed.current = { hash: next.hash, onSettled, fromReceipt };
      }
      setStatus(next);
      return undefined;
    } finally {
      try {
        await refreshAfter(onSettled, confirmed);
      } finally {
        inFlight.current = false;
        setPending(false);
      }
    }
  }

  // Looks the unconfirmed write up again: mined → confirmed or failed (and the
  // usual refresh), not mined yet or lookup failed → still unconfirmed.
  async function checkAgain(): Promise<void> {
    const target = unconfirmed.current;
    if (!target || inFlight.current) return;
    inFlight.current = true;
    setChecking(true);

    let resolved = false;
    let confirmed = false;
    try {
      const receipt = await findTransactionReceipt(target.hash);
      if (!receipt) {
        setStatus(markStillUnconfirmed);
        return;
      }
      resolved = true;
      unconfirmed.current = null;
      if (receipt.status === "reverted") {
        setStatus(
          failureState<T>(
            new TransactionRevertedError(target.hash, receipt),
            target.hash,
          ),
        );
        return;
      }
      try {
        const result = target.fromReceipt?.(receipt);
        setStatus({ phase: "confirmed", hash: target.hash, result });
        confirmed = true;
      } catch (err) {
        setStatus(failureState<T>(err, target.hash));
      }
    } catch (err) {
      console.error("Checking the transaction again failed", err);
      setStatus(markStillUnconfirmed);
    } finally {
      setChecking(false);
      try {
        if (resolved) {
          setPending(true);
          await refreshAfter(target.onSettled, confirmed);
        }
      } finally {
        inFlight.current = false;
        if (resolved) setPending(false);
      }
    }
  }

  // Dismisses a settled outcome, e.g. when the user edits the form again,
  // even while the refresh after it runs. Never clears a write in flight or
  // an unconfirmed one.
  function reset() {
    setStatus((current) => (isDismissable(current) ? IDLE : current));
  }

  const canRun = !pending && status.phase !== "unconfirmed";

  return { run, status, pending, canRun, checking, checkAgain, reset };
}
