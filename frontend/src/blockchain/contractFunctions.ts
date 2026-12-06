import {
  isAddress,
  isAddressEqual,
  parseEventLogs,
  TransactionReceiptNotFoundError,
  type Address,
  type Hash,
  type Hex,
  type ReadContractReturnType,
  type ReplacementReturnType,
  type TransactionReceipt,
  type WaitForTransactionReceiptParameters,
} from "viem";
import { publicClient, getWalletClient } from "./viem";
import { scoreSystemAddress } from "./contract";
import { scoreSystemAbi } from "./abi";
import { isUserRejection, UserFacingError } from "./errors";
import {
  appSecretScope,
  commitHashOf,
  forgetCommitSecret,
  newSalt,
  pruneOlderThan,
  saveCommitSecret,
  type CommitSecret,
} from "./commitSecrets";
import {
  ReceiptUnavailableError,
  ResultUnreadableError,
  TransactionReplacedError,
  TransactionRevertedError,
} from "./txErrors";

const scoreSystem = { address: scoreSystemAddress, abi: scoreSystemAbi } as const;

// The contract's PlayerView struct, derived from the ABI so a new field can't
// be silently left out. nextPlayAt: unix seconds of the next allowed play
// (0 = no cooldown), fixed until the next play, so the UI counts down locally.
export type PlayerData = ReadContractReturnType<
  typeof scoreSystemAbi,
  "getPlayerData"
>;

// Read once so the UI never drifts from the contract. The constants are fixed
// at deploy; `owner` can change through a two-step transfer, which takes a
// page reload to show (no transfer UI yet).
export type GameConfig = {
  owner: Address;
  cooldownTime: bigint;
  tshirtCost: bigint;
  maxAdminGrant: bigint;
  winReward: bigint;
};

export type GameResult = {
  won: boolean;
  guessedNumber: bigint;
  correctNumber: bigint;
};

export async function getGameConfig(): Promise<GameConfig> {
  const [owner, cooldownTime, tshirtCost, maxAdminGrant, winReward] = await Promise.all([
    publicClient.readContract({ ...scoreSystem, functionName: "owner" }),
    publicClient.readContract({ ...scoreSystem, functionName: "COOLDOWN_TIME" }),
    publicClient.readContract({ ...scoreSystem, functionName: "TSHIRT_COST" }),
    publicClient.readContract({ ...scoreSystem, functionName: "MAX_ADMIN_GRANT" }),
    publicClient.readContract({ ...scoreSystem, functionName: "WIN_REWARD" }),
  ]);
  return { owner, cooldownTime, tshirtCost, maxAdminGrant, winReward };
}

// The contract returns a named struct, which viem decodes to an object.
export async function getPlayerData(user: Address): Promise<PlayerData> {
  return publicClient.readContract({
    ...scoreSystem,
    functionName: "getPlayerData",
    args: [user],
  });
}

export async function connectWallet(): Promise<Address> {
  const [account] = await getWalletClient().requestAddresses();
  if (!account) throw new UserFacingError("No wallet account connected");
  return account;
}

// `expected` is the account the UI shows (and keys the write under, see
// pendingWrites). If the wallet has switched accounts before the UI caught up,
// nothing is sent: the write would come from another account than the one
// whose card guards it against a second send.
async function getSigner(expected: Address | undefined) {
  if (!expected) throw new UserFacingError("Connect your wallet first");
  const wallet = getWalletClient();
  const [account] = await wallet.getAddresses();
  if (!account) throw new UserFacingError("Connect your wallet first");
  if (!isAddressEqual(account, expected)) {
    throw new UserFacingError("Your wallet switched accounts. Try again.");
  }
  return { wallet, account };
}

// Called once the wallet has sent the transaction, before it is mined.
export type OnSubmitted = (hash: Hash) => void;

// The sent transaction's sender, nonce and fields, so the wait can still find
// a replacement if the node drops this one before the wait first reads it.
// Best effort: without them viem still detects most replacements by hash.
// Retried, because right after the send a load-balanced RPC may answer from a
// node that hasn't seen the transaction yet. The wallet has already reported
// the hash (onSubmitted), so the retries don't hold up the pending state.
const LOOKUP_RETRY_DELAYS_MS = [250, 500];

async function replacementOf(
  hash: Hash,
): Promise<WaitForTransactionReceiptParameters["replacement"]> {
  for (let attempt = 0; ; attempt++) {
    try {
      const { from, nonce, to, input, value } = await publicClient.getTransaction({
        hash,
      });
      return { from, nonce, to, input, value };
    } catch (err) {
      const delay = LOOKUP_RETRY_DELAYS_MS[attempt];
      if (delay === undefined) {
        // Not fatal, but a replacement the node drops early can now go
        // unnoticed (the write then ends unconfirmed): worth an error.
        console.error(
          "Couldn't look up the sent transaction; waiting by hash only",
          hash,
          err,
        );
        return undefined;
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

async function waitForConfirmation(
  hash: Hash,
  onSubmitted?: OnSubmitted,
): Promise<TransactionReceipt> {
  onSubmitted?.(hash);
  let current = hash;
  let replacement: ReplacementReturnType | undefined;
  let receipt: TransactionReceipt;
  const sent = await replacementOf(hash);
  try {
    receipt = await publicClient.waitForTransactionReceipt({
      hash,
      ...(sent ? { replacement: sent } : {}),
      // viem follows a replacement and resolves with its receipt.
      onReplaced(replaced) {
        replacement = replaced;
        if (replaced.reason === "repriced") {
          // Sped up: the same write under a new hash.
          current = replaced.transaction.hash;
          onSubmitted?.(current);
        }
      },
    });
  } catch (err) {
    // Timeout, receipt not found or an RPC error: the outcome is unknown.
    throw new ReceiptUnavailableError(current, err);
  }
  if (replacement && replacement.reason !== "repriced") {
    throw new TransactionReplacedError(replacement.transaction.hash, hash);
  }
  if (receipt.status === "reverted") {
    throw new TransactionRevertedError(current, receipt);
  }
  return receipt;
}

// For "Check again" after a receipt wait failed: the receipt, or undefined if
// the transaction isn't mined yet. Other failures (RPC down) are thrown.
export async function findTransactionReceipt(
  hash: Hash,
): Promise<TransactionReceipt | undefined> {
  try {
    return await publicClient.getTransactionReceipt({ hash });
  } catch (err) {
    if (err instanceof TransactionReceiptNotFoundError) return undefined;
    throw err;
  }
}

// Every write checks the wallet still sends from `from` (the account on
// screen), simulates so reverts surface with the contract's reason
// before the wallet prompts, then waits for the transaction to be mined.
// `onSubmitted` reports the hash in between, for the pending state.

export async function registerPlayer(
  from: Address | undefined,
  onSubmitted?: OnSubmitted,
) {
  const { wallet, account } = await getSigner(from);
  const { request } = await publicClient.simulateContract({
    ...scoreSystem,
    functionName: "register",
    account,
  });
  return waitForConfirmation(await wallet.writeContract(request), onSubmitted);
}

export async function adminGivePoints(
  from: Address | undefined,
  to: Address,
  amount: bigint,
  onSubmitted?: OnSubmitted,
) {
  const { wallet, account } = await getSigner(from);
  const { request } = await publicClient.simulateContract({
    ...scoreSystem,
    functionName: "adminGivePoints",
    args: [to, amount],
    account,
  });
  return waitForConfirmation(await wallet.writeContract(request), onSubmitted);
}

export async function buyTshirt(
  from: Address | undefined,
  onSubmitted?: OnSubmitted,
) {
  const { wallet, account } = await getSigner(from);
  const { request } = await publicClient.simulateContract({
    ...scoreSystem,
    functionName: "buyTshirt",
    account,
  });
  return waitForConfirmation(await wallet.writeContract(request), onSubmitted);
}

export async function transferPoints(
  from: Address | undefined,
  to: Address,
  amount: bigint,
  onSubmitted?: OnSubmitted,
) {
  const { wallet, account } = await getSigner(from);
  const { request } = await publicClient.simulateContract({
    ...scoreSystem,
    functionName: "transferPoints",
    args: [to, amount],
    account,
  });
  return waitForConfirmation(await wallet.writeContract(request), onSubmitted);
}

// Gas for a reveal, sent explicitly. Wallets estimate at the latest block,
// where a reveal sent right after its commit still reverts RevealTooEarly
// (the reveal needs the block after the commit), so their estimate fails.
// Measured on Anvil: a first win (the costliest path) used 100,319 gas
// (estimated 109,919 at the pending block), a loss about 31k.
export const REVEAL_GAS = 150_000n;

// Gas for a commit, sent explicitly too. On an idle chain the latest block
// can be older than the cooldown's end, so a wallet estimating there gets
// CooldownActive although the pending block (where it will mine) is fine.
// Measured in forge (--isolate --gas-report), a player's first commit is the
// costliest (three storage slots set from zero): 92,949 gas. A forfeit with a
// streak reset uses 48,242, a commit after a reveal with a streak reset
// 80,877. About 40% headroom on the worst case.
export const COMMIT_GAS = 130_000n;

// Step one of a play: locks in `guess` as a hash with a fresh random salt and
// returns that hash. The secret is saved in this browser before anything is
// sent (if it can't be, nothing is sent: the commit could never be revealed).
// Only a rejected wallet prompt proves nothing went out, so only then is the
// secret forgotten again. Any other send error (RPC, transport, the wallet's
// internals) may come after the transaction was broadcast, so the secret is
// kept: an unused one is pruned by the next confirmed commit. Once mined,
// secrets of commits it replaced are forgotten.
//
// Simulated on the pending block, like the reveal, and sent as its own
// explicit call with COMMIT_GAS rather than the simulated request (which
// carries the block tag).
export async function commitGuess(
  from: Address | undefined,
  guess: bigint,
  onSubmitted?: OnSubmitted,
): Promise<Hex> {
  const { wallet, account } = await getSigner(from);
  const salt = newSalt();
  const hash = commitHashOf(guess, salt, account);
  const scope = appSecretScope(account);
  const call = {
    ...scoreSystem,
    functionName: "commit",
    args: [hash],
    account,
    gas: COMMIT_GAS,
  } as const;
  await publicClient.simulateContract({ ...call, blockTag: "pending" });
  saveCommitSecret(scope, hash, { guess, salt });
  let sent: Hash;
  try {
    sent = await wallet.writeContract(call);
  } catch (err) {
    if (isUserRejection(err)) forgetCommitSecret(scope, hash);
    throw err;
  }
  await waitForConfirmation(sent, onSubmitted);
  pruneOlderThan(scope, hash);
  return hash;
}

// Step two: reveals the committed guess and returns the game's result. Both
// the simulation and the send use the pending block and REVEAL_GAS, so a
// reveal right after its commit works (see REVEAL_GAS). The secret is
// forgotten once the reveal is mined, even if its result can't be read; a
// reveal that fails or may not have landed keeps it, to try again.
export async function revealGuess(
  from: Address | undefined,
  secret: CommitSecret,
  onSubmitted?: OnSubmitted,
): Promise<GameResult> {
  const { wallet, account } = await getSigner(from);
  const call = {
    ...scoreSystem,
    functionName: "reveal",
    args: [secret.guess, secret.salt],
    account,
    gas: REVEAL_GAS,
  } as const;
  // The block tag is for the simulation only: the send is the explicit call.
  await publicClient.simulateContract({ ...call, blockTag: "pending" });
  const receipt = await waitForConfirmation(await wallet.writeContract(call), onSubmitted);
  forgetCommitSecret(
    appSecretScope(account),
    commitHashOf(secret.guess, secret.salt, account),
  );
  return readGameResult(receipt);
}

// The chain's current block, for the reveal window countdown. Uncached: the
// client otherwise reuses a block number for a few seconds.
export async function getLatestBlockNumber(): Promise<bigint> {
  return publicClient.getBlockNumber({ cacheTime: 0 });
}

// Live updates (#21): calls onPlayers with every player named in new events
// of this contract (a transfer's sender and recipient, a grant's member, a
// player's game), each once per batch. Covers changes made by others, which
// no write from this page refreshes. Returns the function that stops it.
export function watchPlayerChanges(
  onPlayers: (players: Address[]) => void,
  onError: (error: Error) => void,
): () => void {
  return publicClient.watchContractEvent({
    ...scoreSystem,
    onLogs: (logs) => {
      const players = new Map<string, Address>();
      for (const log of logs) {
        // Every address in an event's args is a player (OpenZeppelin's
        // ownership events name owners, who are refetched only if on screen).
        // A log viem couldn't decode has no args.
        for (const value of Object.values(log.args ?? {})) {
          if (typeof value === "string" && isAddress(value, { strict: false })) {
            players.set(value.toLowerCase(), value);
          }
        }
      }
      if (players.size > 0) onPlayers([...players.values()]);
    },
    onError,
  });
}

// The game's outcome from its mined receipt (also used by "Check again").
export function readGameResult(receipt: TransactionReceipt): GameResult {
  // Only this contract's event: another contract could emit one too.
  const [event] = parseEventLogs({
    abi: scoreSystemAbi,
    eventName: "GamePlayed",
    logs: receipt.logs,
  }).filter((log) => isAddressEqual(log.address, scoreSystemAddress));
  if (!event) {
    throw new ResultUnreadableError(
      receipt.transactionHash,
      "You played, but the result couldn't be read. Check your score.",
    );
  }

  const { won, guessedNumber, correctNumber } = event.args;
  return { won, guessedNumber, correctNumber };
}
