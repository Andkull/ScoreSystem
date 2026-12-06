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
// stays until reset() dismisses it or a new run replaces it.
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
  for (const listener of listeners) listener();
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
  for (const listener of listeners) listener();
}
