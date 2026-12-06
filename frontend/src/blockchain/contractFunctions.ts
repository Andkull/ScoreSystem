import {
  parseEventLogs,
  type Address,
  type Hash,
  type ReadContractReturnType,
  type TransactionReceipt,
} from "viem";
import { publicClient, getWalletClient } from "./viem";
import { scoreSystemAddress } from "./contract";
import { scoreSystemAbi } from "./abi";
import { UserFacingError } from "./errors";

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

async function getSigner() {
  const wallet = getWalletClient();
  const [account] = await wallet.getAddresses();
  if (!account) throw new UserFacingError("Connect your wallet first");
  return { wallet, account };
}

async function waitForConfirmation(hash: Hash): Promise<TransactionReceipt> {
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status === "reverted") {
    throw new UserFacingError("Transaction reverted");
  }
  return receipt;
}

// Every write simulates first so reverts surface with the contract's reason
// before the wallet prompts, then waits for the transaction to be mined.

export async function registerPlayer() {
  const { wallet, account } = await getSigner();
  const { request } = await publicClient.simulateContract({
    ...scoreSystem,
    functionName: "register",
    account,
  });
  return waitForConfirmation(await wallet.writeContract(request));
}

export async function adminGivePoints(to: Address, amount: bigint) {
  const { wallet, account } = await getSigner();
  const { request } = await publicClient.simulateContract({
    ...scoreSystem,
    functionName: "adminGivePoints",
    args: [to, amount],
    account,
  });
  return waitForConfirmation(await wallet.writeContract(request));
}

export async function buyTshirt() {
  const { wallet, account } = await getSigner();
  const { request } = await publicClient.simulateContract({
    ...scoreSystem,
    functionName: "buyTshirt",
    account,
  });
  return waitForConfirmation(await wallet.writeContract(request));
}

export async function transferPoints(to: Address, amount: bigint) {
  const { wallet, account } = await getSigner();
  const { request } = await publicClient.simulateContract({
    ...scoreSystem,
    functionName: "transferPoints",
    args: [to, amount],
    account,
  });
  return waitForConfirmation(await wallet.writeContract(request));
}

export async function playGame(guess: bigint): Promise<GameResult> {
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
  );

  const [event] = parseEventLogs({
    abi: scoreSystemAbi,
    eventName: "GamePlayed",
    logs: receipt.logs,
  });
  if (!event) throw new UserFacingError("Game result missing from transaction");

  const { won, guessedNumber, correctNumber } = event.args;
  return { won, guessedNumber, correctNumber };
}
