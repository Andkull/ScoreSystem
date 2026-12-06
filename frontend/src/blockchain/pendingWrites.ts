import type { Address, Hash, TransactionReceipt } from "viem";
import type { TxState } from "../hooks/useTransaction";

// Writes that must not be sent twice survive a remount here: the cards
// remount when the account changes (App keys BodyComponent on the address),
// which would otherwise drop an unconfirmed write and re-enable sending.
// Module memory only, on purpose: a page reload clears it, which is the way
// out the UI offers when the wallet shows a write was cancelled.

export type WriteKind = "register" | "play" | "transfer" | "tshirt" | "admin";

export type UnconfirmedWrite = {
  hash: Hash;
  message: string;
  failedChecks: number;
  // What "Check again" needs to finish the write like run() would.
  onSettled?: () => Promise<void>;
  fromReceipt?: (receipt: TransactionReceipt) => unknown;
};

// Replaced, never mutated, so useSyncExternalStore sees each change.
// The whole lifecycle of a keyed write lives here, not in the card, so a card
// that remounts mid-write shows the write and its outcome. A settled outcome
// stays until reset() dismisses it, a new run replaces it, or the last card
// showing it unmounts (see observePendingWrite).
export type PendingWrite = {
  // A run or a Check again is under way (including the refresh after it):
  // nothing else may start for this key.
  inFlight: boolean;
  // Buttons show as busy: from the wallet prompt until the refresh after the
  // write has finished.
  pending?: boolean;
  // A Check again lookup is running.
  checking?: boolean;
  // The phase shown, unless `unconfirmed` is set. The store can't carry the
  // card's result type; useTransaction casts it back.
  status?: TxState<unknown>;
  unconfirmed?: UnconfirmedWrite;
};

function isEmpty(write: PendingWrite): boolean {
  return (
    !write.inFlight &&
    !write.pending &&
    !write.checking &&
    !write.unconfirmed &&
    (write.status === undefined || write.status.phase === "idle")
  );
}

const writes = new Map<string, PendingWrite>();
const listeners = new Set<() => void>();
// Mounted cards per key.
const observers = new Map<string, number>();

function notify(): void {
  for (const listener of listeners) listener();
}

// useTransaction without a key stores under its own instance id: once that
// card is gone, no later card can read the entry.
function isLocalKey(key: string): boolean {
  return key.startsWith("local:");
}

// Drops `key`'s entry once no card shows it, unless a later card still needs
// it: a write in flight, or an unconfirmed one (it must stay blocked and
// checkable after a remount). A settled outcome goes, so switching accounts
// away and back doesn't show an old "confirmed" or "failed". An outcome that
// settles while no card is mounted stays for the next one to show; that
// card's own unmount drops it.
function dropIfUnobserved(key: string): void {
  if (observers.has(key)) return;
  const write = writes.get(key);
  if (!write || write.inFlight) return;
  if (write.unconfirmed && !isLocalKey(key)) return;
  writes.delete(key);
  notify();
}

// A mounted card showing `key`; call the returned function on unmount.
// The drop waits a microtask, so StrictMode's unmount-and-remount (and any
// other remount in the same task) keeps the outcome.
export function observePendingWrite(key: string): () => void {
  observers.set(key, (observers.get(key) ?? 0) + 1);
  return () => {
    const left = (observers.get(key) ?? 1) - 1;
    if (left > 0) observers.set(key, left);
    else observers.delete(key);
    queueMicrotask(() => dropIfUnobserved(key));
  };
}

// Call when a run or Check again has finished: an unkeyed write whose card
// unmounted meanwhile is dropped (no card can ever show it). A keyed one is
// kept for the next card that mounts.
export function settlePendingWrite(key: string): void {
  if (isLocalKey(key)) dropIfUnobserved(key);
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

export function updatePendingWrite(
  key: string,
  update: (current: PendingWrite) => PendingWrite,
): void {
  const next = update(writes.get(key) ?? { inFlight: false });
  if (isEmpty(next)) writes.delete(key);
  else writes.set(key, next);
  notify();
}

export function subscribePendingWrites(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// For tests: each starts with no pending writes.
export function clearPendingWrites(): void {
  writes.clear();
  notify();
}

// For tests: how many keys hold an entry.
export function pendingWriteCount(): number {
  return writes.size;
}
