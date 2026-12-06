import {
  BaseError,
  ContractFunctionRevertedError,
  UserRejectedRequestError,
  type ContractErrorArgs,
  type ContractErrorName,
} from "viem";
import { scoreSystemAbi } from "./abi";

type ScoreSystemErrorName = ContractErrorName<typeof scoreSystemAbi>;

// One message per custom error in the contract. The mapped type makes this
// exhaustive: a new error in abi.ts fails the type check until it has copy.
const customErrorMessages: {
  [Name in ScoreSystemErrorName]: (
    args: ContractErrorArgs<typeof scoreSystemAbi, Name>,
    nowMs: number,
  ) => string;
} = {
  NotAdmin: () => "Only the admin can do this",
  NotRegistered: () => "Register first to play, send points or claim a T-shirt",
  AlreadyRegistered: () => "You're already registered",
  InvalidGuess: () => "Pick a number from 1 to 3",
  CooldownActive: ([nextPlayAt], nowMs) => cooldownMessage(nextPlayAt, nowMs),
  ReceiverNotMember: () => "That address isn't a registered member",
  InsufficientPoints: ([have, need]) =>
    `You need ${need} points but have ${have}`,
  TshirtAlreadyClaimed: () => "You've already claimed your T-shirt",
  ZeroAmount: () => "Enter an amount greater than zero",
  SelfTransfer: () => "You can't send points to yourself",
};

function cooldownMessage(nextPlayAt: bigint, nowMs: number): string {
  const secondsLeft = Number(nextPlayAt) - Math.floor(nowMs / 1000);
  if (secondsLeft <= 0) return "Your cooldown has just ended, try again";
  if (secondsLeft < 60) return "You can play again in less than a minute";
  // Round up so the message never promises a play before it's allowed.
  const totalMinutes = Math.ceil(secondsLeft / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0
    ? `You can play again in ${hours}h ${minutes}m`
    : `You can play again in ${minutes}m`;
}

// This guard is what makes the cast in revertMessage safe: it only admits
// names that are keys of the ABI-derived message table.
function isScoreSystemError(name: string): name is ScoreSystemErrorName {
  return Object.hasOwn(customErrorMessages, name);
}

function argCount(name: ScoreSystemErrorName): number {
  const item = scoreSystemAbi.find(
    (entry) => entry.type === "error" && entry.name === name,
  );
  return item && "inputs" in item ? item.inputs.length : 0;
}

const UNKNOWN_REVERT = "The contract rejected this transaction";

function revertMessage(
  revert: ContractFunctionRevertedError,
  nowMs: number,
): string | undefined {
  const name = revert.data?.errorName;
  if (name !== undefined && isScoreSystemError(name)) {
    const args = revert.data?.args ?? [];
    // viem always decodes every arg today; without this check a malformed
    // decode would render "NaNm" or "undefined" through the cast below.
    if (args.length !== argCount(name)) {
      console.warn(`Contract error ${name} decoded with unexpected args`, args);
      return UNKNOWN_REVERT;
    }
    const format = customErrorMessages[name] as (
      // The map is keyed by name, but TypeScript can't correlate a union key
      // with its own args type; viem decoded `args` from this ABI entry.
      args: readonly unknown[],
      nowMs: number,
    ) => string;
    return format(args, nowMs);
  }
  // A plain `revert("...")` string, e.g. from a contract built before v2.
  if (revert.reason) return revert.reason;
  // A selector the ABI doesn't know: viem's message would show it as hex, so
  // the user gets plain text and the selector goes to the console (a stale
  // abi.ts is the usual cause).
  if (revert.signature) {
    console.warn(`Unknown contract error selector ${revert.signature}`);
    return UNKNOWN_REVERT;
  }
  return undefined;
}

// Turns viem's verbose errors into a short message fit for the UI.
// `nowMs` is the time used for countdowns, injectable for tests.
export function getErrorMessage(error: unknown, nowMs = Date.now()): string {
  if (error instanceof BaseError) {
    const revert = error.walk(
      (e) => e instanceof ContractFunctionRevertedError,
    );
    if (revert instanceof ContractFunctionRevertedError) {
      const message = revertMessage(revert, nowMs);
      if (message !== undefined) return message;
    }
    if (error.walk((e) => e instanceof UserRejectedRequestError)) {
      return "Transaction rejected in wallet";
    }
    return error.shortMessage;
  }
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong";
}
