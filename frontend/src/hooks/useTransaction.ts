import { useId, useState, useSyncExternalStore } from "react";
import type { Hash, TransactionReceipt } from "viem";
import { findTransactionReceipt } from "../blockchain/contractFunctions";
import { getErrorMessage, isUserRejection } from "../blockchain/errors";
import {
  getPendingWrite,
  subscribePendingWrites,
  updatePendingWrite,
  type UnconfirmedWrite,
} from "../blockchain/pendingWrites";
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
  | { phase: "unconfirmed"; hash: Hash; message: string; failedChecks?: number }
  | { phase: "unreadable"; hash: Hash; message: string };

// Handed to the action so it can report the hash once the wallet has sent it.
export type TxContext = { onSubmitted: (hash: Hash) => void };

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

function unconfirmedState<T>(write: UnconfirmedWrite): TxState<T> {
  const state = {
    phase: "unconfirmed" as const,
    hash: write.hash,
    message: write.message,
  };
  return write.failedChecks > 0
    ? { ...state, failedChecks: write.failedChecks }
    : state;
}

// Tracks one kind of contract write. `pending` is true from the wallet prompt
// until the data refresh after it has finished, so buttons don't re-enable
// while the page still shows pre-transaction data. `status` moves to its
// outcome as soon as the write settles. Cards gate sending on `canRun`.
//
// `key` (see writeKey: account + kind of write) keeps a write in flight or
// unconfirmed in module memory, so a remount (e.g. switching accounts away
// and back) still blocks a second send. Without a key the hook keeps it for
// its own lifetime only.
export function useTransaction<T = unknown>(key?: string) {
  const localId = useId();
  const storeKey = key ?? `local:${localId}`;
  const pausedHintId = `${localId}-paused`;

  const [localStatus, setLocalStatus] = useState<TxState<T>>(IDLE);
  const [shownKey, setShownKey] = useState(storeKey);
  const [pending, setPending] = useState(false);
  const [checking, setChecking] = useState(false);

  // A different account's write: don't show this one's outcome for it.
  if (shownKey !== storeKey) {
    setShownKey(storeKey);
    setLocalStatus(IDLE);
  }

  const write = useSyncExternalStore(subscribePendingWrites, () =>
    getPendingWrite(storeKey),
  );

  const status: TxState<T> = write?.unconfirmed
    ? unconfirmedState<T>(write.unconfirmed)
    : localStatus;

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
        setLocalStatus((current) =>
          current.phase === "confirmed"
            ? { ...current, refreshFailed: true }
            : current,
        );
      }
    }
  }

  // Resolves to the action's result, or undefined if it failed, or if a write
  // is in flight or unconfirmed for this key (then nothing is sent).
  // `onSettled` runs after either outcome. `fromReceipt` rebuilds the result
  // from a mined receipt, for "Check again" after a receipt wait failed.
  async function run(
    action: (tx: TxContext) => Promise<T>,
    onSettled?: () => Promise<void>,
    fromReceipt?: (receipt: TransactionReceipt) => T,
  ): Promise<T | undefined> {
    const runKey = storeKey;
    // Read the store, not the last render: a double click in the same tick,
    // or a remounted card, must see the write already in flight.
    const current = getPendingWrite(runKey);
    if (current?.inFlight || current?.unconfirmed) return undefined;
    updatePendingWrite(runKey, (w) => ({ ...w, inFlight: true }));

    let hash: Hash | undefined;
    let settled = false;
    let confirmed = false;
    setPending(true);
    setLocalStatus({ phase: "wallet" });
    try {
      const result = await action({
        onSubmitted(submitted) {
          // A late report can't overwrite this run's outcome or a newer run.
          if (settled) return;
          hash = submitted;
          setLocalStatus({ phase: "pending", hash: submitted });
        },
      });
      settled = true;
      confirmed = true;
      setLocalStatus(
        hash === undefined
          ? { phase: "confirmed", result }
          : { phase: "confirmed", hash, result },
      );
      return result;
    } catch (err) {
      settled = true;
      const next = failureState<T>(err, hash);
      if (next.phase === "unconfirmed") {
        // Shown from the store until Check again resolves it.
        setLocalStatus(IDLE);
        updatePendingWrite(runKey, (w) => ({
          ...w,
          unconfirmed: {
            hash: next.hash,
            message: next.message,
            failedChecks: 0,
            onSettled,
            fromReceipt,
          },
        }));
      } else {
        setLocalStatus(next);
      }
      return undefined;
    } finally {
      try {
        await refreshAfter(onSettled, confirmed);
      } finally {
        updatePendingWrite(runKey, (w) => ({ ...w, inFlight: false }));
        setPending(false);
      }
    }
  }

  // Looks the unconfirmed write up again: mined → confirmed or failed (and the
  // usual refresh), not mined yet or lookup failed → still unconfirmed, with
  // the failed check counted so each one is announced.
  async function checkAgain(): Promise<void> {
    const checkKey = storeKey;
    const current = getPendingWrite(checkKey);
    const target = current?.unconfirmed;
    if (!target || current.inFlight) return;
    updatePendingWrite(checkKey, (w) => ({ ...w, inFlight: true }));
    setChecking(true);

    const countFailedCheck = () =>
      updatePendingWrite(checkKey, (w) =>
        w.unconfirmed
          ? {
              ...w,
              unconfirmed: {
                ...w.unconfirmed,
                failedChecks: w.unconfirmed.failedChecks + 1,
              },
            }
          : w,
      );

    let resolved = false;
    let confirmed = false;
    try {
      const receipt = await findTransactionReceipt(target.hash);
      if (!receipt) {
        countFailedCheck();
        return;
      }
      resolved = true;
      if (receipt.status === "reverted") {
        setLocalStatus(
          failureState<T>(
            new TransactionRevertedError(target.hash, receipt),
            target.hash,
          ),
        );
      } else {
        try {
          // The store can't carry T; fromReceipt came from a run() of this
          // key's card, so it builds this card's result.
          const result = target.fromReceipt?.(receipt) as T | undefined;
          setLocalStatus({ phase: "confirmed", hash: target.hash, result });
          confirmed = true;
        } catch (err) {
          setLocalStatus(failureState<T>(err, target.hash));
        }
      }
      updatePendingWrite(checkKey, (w) => ({ ...w, unconfirmed: undefined }));
    } catch (err) {
      console.error("Checking the transaction again failed", target.hash, err);
      countFailedCheck();
    } finally {
      setChecking(false);
      try {
        if (resolved) {
          setPending(true);
          await refreshAfter(target.onSettled, confirmed);
        }
      } finally {
        updatePendingWrite(checkKey, (w) => ({ ...w, inFlight: false }));
        if (resolved) setPending(false);
      }
    }
  }

  // Dismisses a settled outcome, e.g. when the user edits the form again,
  // even while the refresh after it runs. Never clears a write in flight or
  // an unconfirmed one (that lives in the store).
  function reset() {
    setLocalStatus((current) => (isDismissable(current) ? IDLE : current));
  }

  const canRun = !pending && !write?.inFlight && !write?.unconfirmed;
  // For the send button's aria-describedby: why it is disabled.
  const sendDescription = write?.unconfirmed ? pausedHintId : undefined;

  return {
    run,
    status,
    pending,
    canRun,
    checking,
    checkAgain,
    reset,
    pausedHintId,
    sendDescription,
  };
}

