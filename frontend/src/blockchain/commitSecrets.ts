import {
  bytesToHex,
  encodeAbiParameters,
  isHex,
  keccak256,
  size,
  type Address,
  type Hex,
} from "viem";
import { chainConfig } from "./chainConfig";
import { scoreSystemAddress } from "./contract";
import { UserFacingError } from "./errors";

// Commit–reveal (#2, #18): a play first commits keccak256(guess, salt, player),
// then reveals guess and salt. The salt is random and never leaves this
// browser before the reveal, so a commit can only be revealed from here: it
// is kept in localStorage until the reveal is mined. Losing it forfeits the
// play (the commit expires as a loss), which the UI warns about.
//
// Kept in plain text on purpose. Anything same-origin can read localStorage,
// but a leaked secret only tells the guess: it can't be used to reveal for
// the player (only the player can call reveal, and the hash binds the
// player's address), and encrypting it would need a key stored alongside.

export type CommitSecret = { guess: bigint; salt: Hex };

// Whose commits, on which deployment: one storage key each.
export type SecretScope = { chainId: number; contract: Address; account: Address };

// What localStorage holds per commit hash (lower case). `savedAt` orders the
// entries strictly, so pruning can tell the older ones from the one on chain.
type StoredGuess = 1 | 2 | 3;
type StoredEntry = { guess: StoredGuess; salt: Hex; savedAt: number };
type Entries = Record<string, StoredEntry>;

// What a lookup found. "unavailable": the browser won't let this site read
// its data, so the secret may well be there; "missing": readable, but no
// valid secret for this commit.
export type SecretLookup =
  | { status: "found"; secret: CommitSecret }
  | { status: "missing" }
  | { status: "unavailable" };

// Stored data above this is ignored (treated as empty): only a few small
// entries are ever kept, so anything bigger isn't this app's.
const MAX_STORED_CHARS = 64 * 1024;

// The part of Storage used here, so tests can hand in a failing one.
export type SecretStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const STORAGE_REFUSED =
  "Your browser didn't let this site save your guess, so nothing was sent. Allow site data for this page and try again.";

// Even reading window.localStorage can throw (SecurityError when site data is
// blocked).
function getStorage(): SecretStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function newSalt(): Hex {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
}

// Same as the contract's commitHashOf: keccak256(abi.encode(guess, salt, player)).
export function commitHashOf(guess: bigint, salt: Hex, player: Address): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "uint256" }, { type: "bytes32" }, { type: "address" }],
      [guess, salt, player],
    ),
  );
}

export function secretsStorageKey(scope: SecretScope): string {
  return `scoresystem:commits:v1:${scope.chainId}:${scope.contract.toLowerCase()}:${scope.account.toLowerCase()}`;
}

export function appSecretScope(account: Address): SecretScope {
  return { chainId: chainConfig.chainId, contract: scoreSystemAddress, account };
}

function isBytes32(value: unknown): value is Hex {
  return typeof value === "string" && isHex(value, { strict: true }) && size(value) === 32;
}

function toStoredGuess(guess: bigint): StoredGuess | undefined {
  return guess === 1n ? 1 : guess === 2n ? 2 : guess === 3n ? 3 : undefined;
}

function parseEntry(value: unknown): StoredEntry | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { guess, salt, savedAt } = value as Record<string, unknown>;
  if (guess !== 1 && guess !== 2 && guess !== 3) return undefined;
  if (!isBytes32(salt)) return undefined;
  if (typeof savedAt !== "number" || !Number.isFinite(savedAt)) return undefined;
  return { guess, salt: salt.toLowerCase() as Hex, savedAt };
}

// What a read found. `unreadable`: data was stored but couldn't be parsed
// at all (it is kept aside before being saved over, see saveCommitSecret).
type ReadResult = { entries: Entries; raw: string | null; unreadable: boolean };

// Unreadable data is no commits; a bad entry is dropped, the rest kept. Each
// read that drops something logs once.
function parseEntries(raw: string): { entries: Entries; unreadable: boolean } {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    // Only the name: the engine's message can quote the input (salts).
    console.error(
      "Stored commit secrets are unreadable; ignoring them",
      err instanceof Error ? err.name : "Error",
    );
    return { entries: {}, unreadable: true };
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    console.error("Stored commit secrets are unreadable; ignoring them");
    return { entries: {}, unreadable: true };
  }
  const entries: Entries = {};
  let dropped = 0;
  for (const [hash, value] of Object.entries(data)) {
    const entry = parseEntry(value);
    if (entry && isBytes32(hash)) entries[hash.toLowerCase()] = entry;
    else dropped++;
  }
  if (dropped > 0) console.error(`Ignored ${dropped} malformed stored commit secret(s)`);
  return { entries, unreadable: false };
}

// Throws if storage can't be read (SecurityError).
function readEntries(scope: SecretScope, storage: SecretStorage): ReadResult {
  const raw = storage.getItem(secretsStorageKey(scope));
  if (raw === null || raw === "") return { entries: {}, raw, unreadable: false };
  if (raw.length > MAX_STORED_CHARS) {
    console.error(`Stored commit secrets are over ${MAX_STORED_CHARS} characters; ignoring them`);
    return { entries: {}, raw, unreadable: false };
  }
  return { ...parseEntries(raw), raw };
}

function writeEntries(scope: SecretScope, entries: Entries, storage: SecretStorage): void {
  const key = secretsStorageKey(scope);
  if (Object.keys(entries).length === 0) storage.removeItem(key);
  else storage.setItem(key, JSON.stringify(entries));
}

// Saves the secret for `hash` before the commit is sent. Throws a
// UserFacingError if the browser won't keep it (no storage, write refused, or
// it doesn't read back): then the commit must not be sent, since it could
// never be revealed.
export function saveCommitSecret(
  scope: SecretScope,
  hash: Hex,
  secret: CommitSecret,
  storage: SecretStorage | null = getStorage(),
  now: number = Date.now(),
): void {
  // A secret that couldn't be read back, or isn't the one behind `hash`,
  // would make the commit unrevealable: a bug, so nothing may be sent.
  const guess = toStoredGuess(secret.guess);
  if (
    guess === undefined ||
    !isBytes32(secret.salt) ||
    commitHashOf(secret.guess, secret.salt, scope.account) !== hash.toLowerCase()
  ) {
    throw new Error("Refusing to save a commit secret that doesn't match its hash");
  }
  if (!storage) throw new UserFacingError(STORAGE_REFUSED);
  const key = secretsStorageKey(scope);
  let written: string;
  let readBack: string | null;
  try {
    const { entries, raw, unreadable } = readEntries(scope, storage);
    // Not destroyed silently: kept aside for whoever looks into it.
    if (unreadable && raw !== null) storage.setItem(`${key}:corrupt`, raw);
    const newest = Math.max(-Infinity, ...Object.values(entries).map((e) => e.savedAt));
    entries[hash.toLowerCase()] = {
      guess,
      salt: secret.salt.toLowerCase() as Hex,
      savedAt: Math.max(now, newest + 1),
    };
    written = JSON.stringify(entries);
    storage.setItem(key, written);
    readBack = storage.getItem(key);
  } catch (err) {
    console.error("Saving the commit secret failed", err);
    throw new UserFacingError(STORAGE_REFUSED);
  }
  if (readBack !== written) {
    console.error("The saved commit secret didn't read back");
    throw new UserFacingError(STORAGE_REFUSED);
  }
}

let loggedUnexpectedReadError = false;

// The secret for `hash`, if this browser has one that really produces it for
// this account (a tampered or mixed-up entry is never returned). Never throws.
// Blocked storage ("unavailable") isn't logged: it is the browser's setting, shown
// in the UI.
export function findCommitSecret(
  scope: SecretScope,
  hash: Hex,
  storage: SecretStorage | null = getStorage(),
): SecretLookup {
  if (!storage) return { status: "unavailable" };
  let entry: StoredEntry | undefined;
  try {
    entry = readEntries(scope, storage).entries[hash.toLowerCase()];
  } catch (err) {
    // A SecurityError is the browser's setting. Anything else is a bug
    // that would otherwise pass for blocked storage: logged, once (this
    // runs on every render while it lasts).
    const blocked = err instanceof DOMException && err.name === "SecurityError";
    if (!blocked && !loggedUnexpectedReadError) {
      loggedUnexpectedReadError = true;
      console.error("Reading the commit secrets failed unexpectedly", err);
    }
    return { status: "unavailable" };
  }
  if (!entry) return { status: "missing" };
  const secret = { guess: BigInt(entry.guess), salt: entry.salt };
  if (commitHashOf(secret.guess, secret.salt, scope.account) !== hash.toLowerCase()) {
    // Well-formed but not this commit's: the stored data was changed.
    console.error("A stored commit secret doesn't match its commit; ignoring it", hash);
    return { status: "missing" };
  }
  return { status: "found", secret };
}

// Forgets the secret of a revealed commit. Never throws: it runs after the
// reveal is mined, which must not then read as failed.
export function forgetCommitSecret(
  scope: SecretScope,
  hash: Hex,
  storage: SecretStorage | null = getStorage(),
): void {
  if (!storage) return;
  try {
    const { entries } = readEntries(scope, storage);
    const target = hash.toLowerCase();
    if (!Object.hasOwn(entries, target)) return;
    delete entries[target];
    writeEntries(scope, entries, storage);
  } catch (err) {
    console.error("Forgetting the commit secret failed", err);
  }
}

// After a commit is mined: forgets the secrets saved before it, which a newer
// commit has replaced on chain. A no-op unless `onChainHash` is stored here,
// so a zero or unknown hash never deletes anything. Never throws.
export function pruneOlderThan(
  scope: SecretScope,
  onChainHash: Hex,
  storage: SecretStorage | null = getStorage(),
): void {
  if (!storage) return;
  try {
    const { entries } = readEntries(scope, storage);
    const current = entries[onChainHash.toLowerCase()];
    if (!current) return;
    const kept = Object.fromEntries(
      Object.entries(entries).filter(([, entry]) => entry.savedAt >= current.savedAt),
    );
    if (Object.keys(kept).length === Object.keys(entries).length) return;
    writeEntries(scope, kept, storage);
  } catch (err) {
    console.error("Pruning old commit secrets failed", err);
  }
}
