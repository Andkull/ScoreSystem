import { use, useId, useLayoutEffect, useSyncExternalStore } from "react";
import type { Address, Hash, TransactionReceipt } from "viem";
import { findTransactionReceipt } from "../blockchain/contractFunctions";
import { getErrorMessage, isUserRejection } from "../blockchain/errors";
import {
  countFailedCheck,
  dismissOutcome,
  finishWrite,
  getPendingWrite,
  LOCAL_KEY_PREFIX,
  markRefreshFailed,
  observePendingWrite,
  setLock,
  setOutcome,
  startWrite,
  subscribePendingWrites,
  type SettleInfo,
  type StoredOutcome,
} from "../blockchain/pendingWrites";
import {
  ReceiptUnavailableError,
  ResultUnreadableError,
  TransactionReplacedError,
  TransactionRevertedError,
} from "../blockchain/txErrors";
import { WriteGateContext } from "./writeGate";

// The lifecycle every contract write goes through, shown the same way on every
// card by TxStatus:
//   idle → wallet (simulating, then waiting for the wallet prompt)
//        → pending (sent, waiting for the receipt)
//        → confirmed | failed | rejected | unconfirmed | unreadable
// A write can fail before it is sent (a simulated revert), so `failed` only
// has a hash when the transaction made it on chain. `unconfirmed` (receipt
// unavailable) and `unreadable` (mined, result unreadable) are not failures:
// the transaction may have gone through, so they never read as one.
// `unconfirmed` blocks sending until "Check again" resolves it.
// `confirmed` has a hash whenever the wallet reported one; without a hash it
// always has the run's result. `result` is missing only when "Check again"
// confirmed a write without a `fromReceipt`: cards then show default copy.
// `refreshFailed`: mined (confirmed or unreadable), but the data refresh
// after it failed.
export type TxState<T> =
  | { phase: "idle" }
  | { phase: "wallet" }
  | { phase: "pending"; hash: Hash }
  | { phase: "confirmed"; hash: Hash; result?: T; refreshFailed?: true }
  | { phase: "confirmed"; hash?: undefined; result: T; refreshFailed?: true }
  | { phase: "failed"; hash?: Hash; message: string }
  | { phase: "rejected"; message: string }
  | { phase: "unconfirmed"; hash: Hash; message: string; failedChecks?: number }
  | { phase: "unreadable"; hash: Hash; message: string; refreshFailed?: true };

// Handed to the action so it can report the hash once the wallet has sent it.
export type TxContext = { onSubmitted: (hash: Hash) => void };

export type { SettleInfo };

// What "Check again" runs once the receipt is found. A card passes its
// current ones: after a remount, the ones stored by run() belong to the card
// that sent the write. `onSettled` gets the counterparties run() was given.
export type CheckAgainCallbacks<T> = {
  onSettled?: (info: SettleInfo) => Promise<void>;
  fromReceipt?: (receipt: TransactionReceipt) => T;
};

type FailureState = Extract<
  TxState<never>,
  { phase: "failed" | "rejected" | "unconfirmed" | "unreadable" }
>;

const IDLE = { phase: "idle" } as const;

function failureState(err: unknown, trackedHash: Hash | undefined): FailureState {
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

// A failure as stored: an unconfirmed write keeps what Check again needs.
function storedFailure(
  failure: FailureState,
  pending: Omit<
    Extract<StoredOutcome, { phase: "unconfirmed" }>,
    "phase" | "hash" | "message" | "failedChecks"
  >,
): StoredOutcome {
  return failure.phase === "unconfirmed"
    ? { phase: "unconfirmed", hash: failure.hash, message: failure.message, failedChecks: 0, ...pending }
    : failure;
}

// The one place a stored outcome gets the card's result type back. Sound
// because a key is one account's one kind of write: every outcome under it
// was built by that card kind's own run() or Check again, i.e. holds its T.
function toCardState<T>(outcome: StoredOutcome | undefined): TxState<T> {
  if (!outcome) return IDLE;
  if (outcome.phase === "unconfirmed") {
    const { hash, message, failedChecks } = outcome;
    return failedChecks > 0
      ? { phase: "unconfirmed", hash, message, failedChecks }
      : { phase: "unconfirmed", hash, message };
  }
  return outcome as TxState<T>;
}

// Tracks one kind of contract write. `pending` is true from the wallet prompt
// until the data refresh after it has finished, so buttons don't re-enable
// while the page still shows pre-transaction data. `status` moves to its
// outcome as soon as the write settles. Cards gate sending on `canRun`.
//
// The whole lifecycle lives in the pending-writes store under `key` (see
// writeKey: account + kind of write), so a card that remounts (e.g. switching
// accounts away and back) still shows the write in flight, then its outcome,
// and still blocks a second send. Without a key it is kept under an id of
// this hook instance, i.e. for its own lifetime only. When outcomes are
// dropped: see pendingWrites (observePendingWrite, mustKeep).
export function useTransaction<T = unknown>(key?: string) {
  const localId = useId();
  const storeKey = key ?? `${LOCAL_KEY_PREFIX}${localId}`;
  const pausedHintId = `${localId}-paused`;

  // Closed e.g. on the wrong network (see writeGate.ts).
  const gate = use(WriteGateContext);

  const write = useSyncExternalStore(subscribePendingWrites, () =>
    getPendingWrite(storeKey),
  );
  // Layout effect: an old outcome the store drops on mount is gone before the
  // first paint instead of flashing.
  useLayoutEffect(() => observePendingWrite(storeKey), [storeKey]);

  const status = toCardState<T>(write?.outcome);
  const lock = write?.lock ?? "idle";
  const pending = lock === "sending" || lock === "refreshing";
  const checking = lock === "checking";
  const unconfirmed = write?.outcome?.phase === "unconfirmed";

  // Runs `onSettled` (a data refresh); its failure is logged and, after a
  // mined write, shown (markRefreshFailed), but never changes the outcome.
  async function refreshAfter(
    target: string,
    onSettled: ((info: SettleInfo) => Promise<void>) | undefined,
    also: readonly Address[],
  ) {
    try {
      if (onSettled) await onSettled({ also });
    } catch (refreshError) {
      console.error("Refresh after transaction failed", refreshError);
      markRefreshFailed(target);
    }
  }

  // Resolves to the action's result, or undefined if it failed, or if a write
  // is in flight or unconfirmed for this key (then nothing is sent).
  // `onSettled` runs after a settled outcome, with `also` (the write's
  // counterparties); not after an unconfirmed one, where nothing is known to
  // have changed (Check again refreshes once it resolves). `fromReceipt`
  // rebuilds the result from a mined receipt, for "Check again".
  async function run(
    action: (tx: TxContext) => Promise<T>,
    onSettled?: (info: SettleInfo) => Promise<void>,
    fromReceipt?: (receipt: TransactionReceipt) => T,
    also: readonly Address[] = [],
  ): Promise<T | undefined> {
    const runKey = storeKey;
    // The buttons are disabled too; this covers a click racing a re-render.
    if (gate.blocked) return undefined;
    // Reads the store, not the last render: a double click in the same tick,
    // or a remounted card, must see the write already in flight.
    if (!startWrite(runKey, "sending", { phase: "wallet" })) return undefined;

    let hash: Hash | undefined;
    let settled = false;
    // Unconfirmed: nothing is known to have changed. Rejected: nothing was
    // sent, and a refresh would keep the button busy under the rejection.
    let skipRefresh = false;
    try {
      const result = await action({
        onSubmitted(submitted) {
          // A late report can't overwrite this run's outcome or a newer run.
          if (settled) return;
          hash = submitted;
          setOutcome(runKey, { phase: "pending", hash: submitted });
        },
      });
      settled = true;
      setOutcome(
        runKey,
        hash === undefined
          ? { phase: "confirmed", result }
          : { phase: "confirmed", hash, result },
      );
      return result;
    } catch (err) {
      settled = true;
      const failure = failureState(err, hash);
      skipRefresh = failure.phase === "unconfirmed" || failure.phase === "rejected";
      setOutcome(runKey, storedFailure(failure, { also, onSettled, fromReceipt }));
      return undefined;
    } finally {
      try {
        if (!skipRefresh) await refreshAfter(runKey, onSettled, also);
      } finally {
        finishWrite(runKey);
      }
    }
  }

  // Looks the unconfirmed write up again: mined → confirmed or failed (and the
  // usual refresh), not mined yet or lookup failed → still unconfirmed, with
  // the failed check counted so each one is announced. `callbacks` replace
  // the ones the sending run() stored, each when given; the counterparties
  // are always the stored ones.
  async function checkAgain(callbacks: CheckAgainCallbacks<T> = {}): Promise<void> {
    const checkKey = storeKey;
    const target = getPendingWrite(checkKey)?.outcome;
    if (target?.phase !== "unconfirmed") return;
    if (!startWrite(checkKey, "checking")) return;
    const onSettled = callbacks.onSettled ?? target.onSettled;
    const fromReceipt = callbacks.fromReceipt ?? target.fromReceipt;
    const kept = { also: target.also, onSettled, fromReceipt };

    let resolved = false;
    try {
      const receipt = await findTransactionReceipt(target.hash);
      if (!receipt) {
        countFailedCheck(checkKey);
        return;
      }
      resolved = true;
      if (receipt.status === "reverted") {
        setOutcome(
          checkKey,
          storedFailure(
            failureState(new TransactionRevertedError(target.hash, receipt), target.hash),
            kept,
          ),
        );
      } else {
        try {
          const result = fromReceipt?.(receipt);
          setOutcome(checkKey, { phase: "confirmed", hash: target.hash, result });
        } catch (err) {
          // It mined: whatever went wrong reading it, it isn't a failed write.
          let unreadable = err;
          if (!(err instanceof ResultUnreadableError)) {
            console.error("Reading the transaction result failed", target.hash, err);
            unreadable = new ResultUnreadableError(
              target.hash,
              "The transaction went through, but its result couldn't be read. Reload to see the latest data.",
            );
          }
          setOutcome(checkKey, storedFailure(failureState(unreadable, target.hash), kept));
        }
      }
    } catch (err) {
      console.error("Checking the transaction again failed", target.hash, err);
      countFailedCheck(checkKey);
    } finally {
      try {
        if (resolved) {
          setLock(checkKey, "refreshing");
          await refreshAfter(checkKey, onSettled, target.also);
        }
      } finally {
        finishWrite(checkKey);
      }
    }
  }

  // Dismisses a settled outcome, e.g. when the user edits the form again;
  // while the refresh after it runs, once that is done (and kept if the
  // refresh failed). Never clears a write in flight or an unconfirmed one.
  function reset() {
    dismissOutcome(storeKey);
  }

  const canRun = lock === "idle" && !unconfirmed && !gate.blocked;
  // For the send button's aria-describedby: why it is disabled. The paused
  // hint goes last: styles/shared.css styles a paused button by that id suffix.
  const sendDescription =
    [gate.blocked ? gate.reasonId : undefined, unconfirmed ? pausedHintId : undefined]
      .filter(Boolean)
      .join(" ") || undefined;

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
