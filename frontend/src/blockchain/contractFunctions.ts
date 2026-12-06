import {
  parseEventLogs,
  TransactionReceiptNotFoundError,
  type Address,
  type Hash,
  type ReplacementReturnType,
  type TransactionReceipt,
} from "viem";
import { publicClient, getWalletClient } from "./viem";
import { scoreSystemAddress } from "./contract";
import { scoreSystemAbi } from "./abi";
import { UserFacingError } from "./errors";
import {
  ReceiptUnavailableError,
  ResultUnreadableError,
  TransactionReplacedError,
  TransactionRevertedError,
} from "./txErrors";

const scoreSystem = { address: scoreSystemAddress, abi: scoreSystemAbi } as const;

export type PlayerData = {
  score: bigint;
  registered: boolean;
  wonTshirt: boolean;
  lastPlayed: bigint;
};

// Read once so the UI never drifts from the contract. The constants are fixed
// at deploy; `owner` can change through a two-step transfer, which takes a
// page reload to show (no transfer UI yet).
export type GameConfig = {
  owner: Address;
  cooldownTime: bigint;
  tshirtCost: bigint;
  maxAdminGrant: bigint;
};

export type GameResult = {
  won: boolean;
  guessedNumber: bigint;
  correctNumber: bigint;
};

export async function getGameConfig(): Promise<GameConfig> {
  const [owner, cooldownTime, tshirtCost, maxAdminGrant] = await Promise.all([
    publicClient.readContract({ ...scoreSystem, functionName: "owner" }),
    publicClient.readContract({ ...scoreSystem, functionName: "COOLDOWN_TIME" }),
    publicClient.readContract({ ...scoreSystem, functionName: "TSHIRT_COST" }),
    publicClient.readContract({ ...scoreSystem, functionName: "MAX_ADMIN_GRANT" }),
  ]);
  return { owner, cooldownTime, tshirtCost, maxAdminGrant };
}

export async function getPlayerData(user: Address): Promise<PlayerData> {
  const [score, registered, wonTshirt, lastPlayed] =
    await publicClient.readContract({
      ...scoreSystem,
      functionName: "getPlayerData",
      args: [user],
    });
  return { score, registered, wonTshirt, lastPlayed };
}

export async function connectWallet(): Promise<Address> {
  const [account] = await getWalletClient().requestAddresses();
  if (!account) throw new UserFacingError("No wallet account connected");
  return account;
}

async function getSigner() {
  const wallet = getWalletClient();
  const [account] = await wallet.getAddresses();
  if (!account) throw new UserFacingError("Connect your wallet first");
  return { wallet, account };
}

// Called once the wallet has sent the transaction, before it is mined.
export type OnSubmitted = (hash: Hash) => void;

async function waitForConfirmation(
  hash: Hash,
  onSubmitted?: OnSubmitted,
): Promise<TransactionReceipt> {
  onSubmitted?.(hash);
  let current = hash;
  let replacement: ReplacementReturnType | undefined;
  let receipt: TransactionReceipt;
  try {
    receipt = await publicClient.waitForTransactionReceipt({
      hash,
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
    throw new TransactionReplacedError(hash);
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

// Every write simulates first so reverts surface with the contract's reason
// before the wallet prompts, then waits for the transaction to be mined.
// `onSubmitted` reports the hash in between, for the pending state.

export async function registerPlayer(onSubmitted?: OnSubmitted) {
  const { wallet, account } = await getSigner();
  const { request } = await publicClient.simulateContract({
    ...scoreSystem,
    functionName: "register",
    account,
  });
  return waitForConfirmation(await wallet.writeContract(request), onSubmitted);
}

export async function adminGivePoints(
  to: Address,
  amount: bigint,
  onSubmitted?: OnSubmitted,
) {
  const { wallet, account } = await getSigner();
  const { request } = await publicClient.simulateContract({
    ...scoreSystem,
    functionName: "adminGivePoints",
    args: [to, amount],
    account,
  });
  return waitForConfirmation(await wallet.writeContract(request), onSubmitted);
}

export async function buyTshirt(onSubmitted?: OnSubmitted) {
  const { wallet, account } = await getSigner();
  const { request } = await publicClient.simulateContract({
    ...scoreSystem,
    functionName: "buyTshirt",
    account,
  });
  return waitForConfirmation(await wallet.writeContract(request), onSubmitted);
}

export async function transferPoints(
  to: Address,
  amount: bigint,
  onSubmitted?: OnSubmitted,
) {
  const { wallet, account } = await getSigner();
  const { request } = await publicClient.simulateContract({
    ...scoreSystem,
    functionName: "transferPoints",
    args: [to, amount],
    account,
  });
  return waitForConfirmation(await wallet.writeContract(request), onSubmitted);
}

export async function playGame(
  guess: bigint,
  onSubmitted?: OnSubmitted,
): Promise<GameResult> {
  const { wallet, account } = await getSigner();
  const { request } = await publicClient.simulateContract({
    ...scoreSystem,
    functionName: "playGame",
    args: [guess],
    account,
    // Fixed limit: the random result depends on block.timestamp, so gas
    // estimation can pick the cheaper losing path and a win runs out of gas.
    gas: 100_000n,
  });
  const receipt = await waitForConfirmation(
    await wallet.writeContract(request),
    onSubmitted,
  );
  return readGameResult(receipt);
}

// The game's outcome from its mined receipt (also used by "Check again").
export function readGameResult(receipt: TransactionReceipt): GameResult {
  const [event] = parseEventLogs({
    abi: scoreSystemAbi,
    eventName: "GamePlayed",
    logs: receipt.logs,
  });
  if (!event) {
    throw new ResultUnreadableError(
      receipt.transactionHash,
      "You played, but the result couldn't be read. Check your score.",
    );
  }

  const { won, guessedNumber, correctNumber } = event.args;
  return { won, guessedNumber, correctNumber };
}
