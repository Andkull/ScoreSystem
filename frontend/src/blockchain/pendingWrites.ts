import type { Address, Hash, TransactionReceipt } from "viem";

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
export type PendingWrite = {
  inFlight: boolean;
  unconfirmed?: UnconfirmedWrite;
};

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
  if (!next.inFlight && !next.unconfirmed) writes.delete(key);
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
