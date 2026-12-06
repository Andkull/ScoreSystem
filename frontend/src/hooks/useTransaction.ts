import { useState } from "react";
import type { Hash } from "viem";
import { getErrorMessage, isUserRejection } from "../blockchain/errors";

// The lifecycle every contract write goes through, shown the same way on every
// card by TxStatus:
//   idle → wallet (simulating, then waiting for the wallet prompt)
//        → pending (sent, waiting for the receipt)
//        → confirmed | failed | rejected
// A write can fail before it is sent (a simulated revert), so `failed` only
// has a hash when the transaction made it on chain.
export type TxState<T> =
  | { phase: "idle" }
  | { phase: "wallet" }
  | { phase: "pending"; hash: Hash }
  | { phase: "confirmed"; hash?: Hash; result: T }
  | { phase: "failed"; hash?: Hash; message: string }
  | { phase: "rejected"; message: string };

// Handed to the action so it can report the hash once the wallet has sent it.
export type TxContext = { onSubmitted: (hash: Hash) => void };

const IDLE = { phase: "idle" } as const;

// Tracks one kind of contract write. `pending` is true from the wallet prompt
// until the data refresh after it has finished, so buttons don't re-enable
// while the page still shows pre-transaction data. `status` moves to its
// outcome as soon as the write settles.
export function useTransaction<T = unknown>() {
  const [status, setStatus] = useState<TxState<T>>(IDLE);
  const [pending, setPending] = useState(false);

  // Resolves to the action's result, or undefined if it failed. `onSettled`
  // (typically a data refresh) runs after either outcome; its own failure is
  // logged and never changes the action's outcome or leaves `pending` stuck.
  async function run(
    action: (tx: TxContext) => Promise<T>,
    onSettled?: () => Promise<void>,
  ): Promise<T | undefined> {
    let hash: Hash | undefined;
    setPending(true);
    setStatus({ phase: "wallet" });
    try {
      const result = await action({
        onSubmitted(submitted) {
          hash = submitted;
          setStatus({ phase: "pending", hash: submitted });
        },
      });
      setStatus(
        hash === undefined
          ? { phase: "confirmed", result }
          : { phase: "confirmed", hash, result },
      );
      return result;
    } catch (err) {
      console.error(err);
      const message = getErrorMessage(err);
      if (isUserRejection(err)) {
        setStatus({ phase: "rejected", message });
      } else {
        setStatus(
          hash === undefined
            ? { phase: "failed", message }
            : { phase: "failed", hash, message },
        );
      }
      return undefined;
    } finally {
      try {
        if (onSettled) await onSettled();
      } catch (refreshError) {
        console.error(refreshError);
      } finally {
        setPending(false);
      }
    }
  }

  // Dismisses a finished outcome, e.g. when the user edits the form again.
  // Does nothing while a write or its refresh is still running.
  function reset() {
    if (!pending) setStatus(IDLE);
  }

  return { run, status, pending, reset };
}
