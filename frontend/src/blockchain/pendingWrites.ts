import type { Address, Hash, TransactionReceipt } from "viem";
import type { TxState } from "../hooks/useTransaction";

// Writes that must not be sent twice survive a remount here: the cards
// remount when the account changes (App keys BodyComponent on the address),
// which would otherwise drop an unconfirmed write and re-enable sending.
// Module memory only, on purpose: a page reload clears it, which is the way
// out the UI offers when the wallet shows a write was cancelled.

export type WriteKind = "register" | "commit" | "reveal" | "transfer" | "tshirt" | "admin";

// Who else a write changed (a transfer's recipient, an admin grant's member):
// their data is refreshed and checked after it settles.
export type SettleInfo = { also: readonly Address[] };

// An unconfirmed write keeps what "Check again" needs to finish it the way
// run() would have.
export type UnconfirmedOutcome = {
  readonly phase: "unconfirmed";
  readonly hash: Hash;
  readonly message: string;
  readonly failedChecks: number;
  readonly also: readonly Address[];
  readonly onSettled?: (info: SettleInfo) => Promise<void>;
  readonly fromReceipt?: (receipt: TransactionReceipt) => unknown;
};

// What a write shows once started. The store can't carry each card's result
// type, so results are `unknown` here (see useTransaction's toCardState).
export type StoredOutcome =
  | Exclude<TxState<unknown>, { phase: "idle" } | { phase: "unconfirmed" }>
  | UnconfirmedOutcome;

// What is running for a key, one at a time:
// - "sending": a run(), from the wallet prompt until the refresh after it;
// - "checking": a Check again lookup;
// - "refreshing": the refresh after a Check again found the receipt.
// Anything but "idle" means nothing else may start for this key.
export type WriteLock = "idle" | "sending" | "checking" | "refreshing";

// Replaced, never mutated, so useSyncExternalStore sees each change.
export type PendingWrite = Readonly<{
  lock: WriteLock;
  outcome?: StoredOutcome;
  // When `outcome` last changed (ms), to tell an old outcome from a fresh one.
  settledAt?: number;
  // The user dismissed the outcome while its refresh ran: applied once the
  // lock is released (finishWrite), unless the refresh failed.
  dismissRequested?: boolean;
}>;

// An outcome that settled while no card showed it is dropped by the next card
// to mount once it is older than this: a user returning to the page much later
// shouldn't see an old "confirmed". Unconfirmed, unreadable and mined-failed
// outcomes are never dropped this way (see mustKeep).
export const STALE_OUTCOME_MS = 5 * 60_000;

const writes = new Map<string, PendingWrite>();
const listeners = new Set<() => void>();
// Mounted cards per key.
const observers = new Map<string, number>();

function notify(): void {
  for (const listener of listeners) listener();
}

// useTransaction without a key stores under its own instance id: once that
// card is gone, no later card can read the entry.
export const LOCAL_KEY_PREFIX = "local:";
function isLocalKey(key: string): boolean {
  return key.startsWith(LOCAL_KEY_PREFIX);
}

// Outcomes a later card must still show, because the write went (or may have
// gone) through on chain: after a remount the user still sees what happened
// to it. Only unconfirmed also blocks sending (startWrite); the others are
// final, so a new send just replaces them. Kept until dismissed or replaced
// (unconfirmed: until Check again resolves it).
function mustKeep(outcome: StoredOutcome | undefined): boolean {
  if (!outcome) return false;
  return (
    outcome.phase === "unconfirmed" ||
    outcome.phase === "unreadable" ||
    (outcome.phase === "failed" && outcome.hash !== undefined)
  );
}

function put(key: string, next: PendingWrite): void {
  if (next.lock === "idle" && next.outcome === undefined) writes.delete(key);
  else writes.set(key, next);
  notify();
}

function update(key: string, change: (current: PendingWrite) => PendingWrite): void {
  put(key, change(writes.get(key) ?? { lock: "idle" }));
}

// Drops `key`'s entry once no card shows it, unless a later card still needs
// it: a write in progress, or an outcome that must be kept (keyed only; no
// card can ever read a local key again).
function dropIfUnobserved(key: string): void {
  if (observers.has(key)) return;
  const write = writes.get(key);
  if (!write || write.lock !== "idle") return;
  if (!isLocalKey(key) && mustKeep(write.outcome)) return;
  writes.delete(key);
  notify();
}

// A mounted card showing `key`; call the returned function on unmount.
// The first card to mount drops an old outcome that settled while no card was
// mounted. The drop on unmount waits a microtask, so StrictMode's
// unmount-and-remount (and any other remount in the same task) keeps it.
export function observePendingWrite(key: string, now = Date.now()): () => void {
  const first = !observers.has(key);
  observers.set(key, (observers.get(key) ?? 0) + 1);
  const write = writes.get(key);
  if (
    first &&
    write &&
    write.lock === "idle" &&
    !mustKeep(write.outcome) &&
    write.settledAt !== undefined &&
    now - write.settledAt > STALE_OUTCOME_MS
  ) {
    writes.delete(key);
    notify();
  }
  return () => {
    const left = (observers.get(key) ?? 1) - 1;
    if (left > 0) observers.set(key, left);
    else observers.delete(key);
    queueMicrotask(() => dropIfUnobserved(key));
  };
}

export function writeKey(
  account: Address | undefined,
  kind: WriteKind,
): string | undefined {
  return account ? `${account.toLowerCase()}:${kind}` : undefined;
}

export function getPendingWrite(key: string): PendingWrite | undefined {
  return writes.get(key);
}

export function subscribePendingWrites(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// --- Intent-level operations, used by useTransaction only ---

// Takes the lock for a run() or a Check again, optionally showing `outcome`
// (e.g. the wallet prompt). Returns false, changing nothing, if something is
// already running for `key` or (for a run) an unconfirmed write blocks it.
export function startWrite(
  key: string,
  lock: Exclude<WriteLock, "idle">,
  outcome?: StoredOutcome,
): boolean {
  const current = writes.get(key);
  if (current && current.lock !== "idle") return false;
  const unconfirmed = current?.outcome?.phase === "unconfirmed";
  if (lock === "sending" && unconfirmed) return false;
  if (lock !== "sending" && !unconfirmed) return false;
  update(key, (w) =>
    outcome
      ? { ...w, lock, outcome, settledAt: Date.now(), dismissRequested: undefined }
      : { ...w, lock },
  );
  return true;
}

// Shows a new outcome for a write in progress.
export function setOutcome(key: string, outcome: StoredOutcome): void {
  update(key, (w) => ({
    ...w,
    outcome,
    settledAt: Date.now(),
    dismissRequested: undefined,
  }));
}

// Moves a write in progress to another step (e.g. Check again → its refresh).
export function setLock(key: string, lock: Exclude<WriteLock, "idle">): void {
  update(key, (w) => (w.lock === "idle" ? w : { ...w, lock }));
}

// Notes a refresh failure on a mined outcome (confirmed or unreadable), if it
// is still shown.
export function markRefreshFailed(key: string): void {
  update(key, (w) =>
    w.outcome?.phase === "confirmed" || w.outcome?.phase === "unreadable"
      ? { ...w, outcome: { ...w.outcome, refreshFailed: true } }
      : w,
  );
}

// Counts a Check again that didn't resolve the unconfirmed write.
export function countFailedCheck(key: string): void {
  update(key, (w) =>
    w.outcome?.phase === "unconfirmed"
      ? {
          ...w,
          outcome: { ...w.outcome, failedChecks: w.outcome.failedChecks + 1 },
        }
      : w,
  );
}

// Releases the lock once a run() or Check again (and its refresh) is done,
// applying a dismissal requested meanwhile unless the refresh failed (that
// warning must be seen). An unkeyed write whose card unmounted meanwhile is
// dropped.
export function finishWrite(key: string): void {
  update(key, ({ dismissRequested, ...w }) => {
    const outcome = w.outcome;
    const refreshFailed =
      (outcome?.phase === "confirmed" || outcome?.phase === "unreadable") &&
      outcome.refreshFailed === true;
    return dismissRequested && !refreshFailed && isDismissable(outcome)
      ? { lock: "idle" }
      : { ...w, lock: "idle" };
  });
  if (isLocalKey(key)) dropIfUnobserved(key);
}

// Settled outcomes only: never an unconfirmed write (it may still land, so
// sending must stay blocked) or one in flight.
function isDismissable(outcome: StoredOutcome | undefined): boolean {
  return (
    outcome !== undefined &&
    outcome.phase !== "unconfirmed" &&
    outcome.phase !== "wallet" &&
    outcome.phase !== "pending"
  );
}

// Dismisses a settled outcome (the user moved on). While its refresh still
// runs, only notes the request (finishWrite applies it), so a refresh failure
// is still shown on the outcome.
export function dismissOutcome(key: string): void {
  const write = writes.get(key);
  if (!write || !isDismissable(write.outcome)) return;
  if (write.lock !== "idle") {
    update(key, (w) => ({ ...w, dismissRequested: true }));
    return;
  }
  update(key, ({ lock }) => ({ lock }));
}

// --- Test helpers ---

export const pendingWritesForTests = {
  // Each test starts with no pending writes and no mounted cards.
  clear(): void {
    writes.clear();
    observers.clear();
    notify();
  },
  // How many keys hold an entry.
  count(): number {
    return writes.size;
  },
};
