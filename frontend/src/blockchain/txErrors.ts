import type { Hash, TransactionReceipt } from "viem";
import { UserFacingError } from "./errors";

// Errors a write can end with after the wallet has sent it, so they all carry
// the hash. Kept free of client setup so the UI and tests can import them.
// Their messages are user copy: as UserFacingErrors, getErrorMessage shows
// them as is rather than the generic fallback.

// Mined, but the contract reverted it.
export class TransactionRevertedError extends UserFacingError {
  override name = "TransactionRevertedError";
  readonly hash: Hash;
  readonly receipt: TransactionReceipt;

  constructor(hash: Hash, receipt: TransactionReceipt) {
    super("The transaction failed on-chain, so nothing changed.", {
      cause: receipt,
    });
    this.hash = hash;
    this.receipt = receipt;
  }
}

// The wallet cancelled or replaced it with a different transaction, so the
// one the app sent never ran. (A sped-up, "repriced" one is the same write.)
// `hash` is the transaction that ran in its place (shown on the card, since
// the replaced one never will); `replacedHash` is the one the app sent.
export class TransactionReplacedError extends UserFacingError {
  override name = "TransactionReplacedError";
  readonly hash: Hash;
  readonly replacedHash: Hash;

  constructor(hash: Hash, replacedHash: Hash) {
    super(
      "This transaction was cancelled or replaced in your wallet, so it didn't go through.",
    );
    this.hash = hash;
    this.replacedHash = replacedHash;
  }
}

// Sent, but the receipt couldn't be fetched (timeout, RPC error...). The
// transaction may still be mined, so this isn't a failure.
export class ReceiptUnavailableError extends UserFacingError {
  override name = "ReceiptUnavailableError";
  readonly hash: Hash;

  constructor(hash: Hash, cause: unknown) {
    super(
      "We couldn't confirm the transaction yet. It may still go through, so check your wallet's activity.",
      { cause },
    );
    this.hash = hash;
  }
}

// Mined successfully, but the result the UI needs (an event) couldn't be read
// from the receipt. The write happened, so retrying would be wrong.
export class ResultUnreadableError extends UserFacingError {
  override name = "ResultUnreadableError";
  readonly hash: Hash;

  constructor(hash: Hash, message: string) {
    super(message);
    this.hash = hash;
  }
}
