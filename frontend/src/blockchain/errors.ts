import {
  AbiDecodingDataSizeTooSmallError,
  AbiDecodingZeroDataError,
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  HttpRequestError,
  ResourceUnavailableRpcError,
  TimeoutError,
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
  // OpenZeppelin Ownable2Step's errors, inherited by ScoreSystem.
  // Accurate for adminGivePoints, the only owner action the UI sends. It is
  // also what acceptOwnership reverts with for the wrong caller: revisit the
  // copy if a hand-over flow is added to the UI.
  OwnableUnauthorizedAccount: () => "Only the admin can do this.",
  OwnableInvalidOwner: () => "That address can't become the admin.",
  GrantTooLarge: ([, max]) => `You can award at most ${max} points at a time.`,
  RenounceDisabled: () => "Admin rights can't be given up, only handed over.",
  NotRegistered: () => "Register in your profile first.",
  AlreadyRegistered: () => "You're already registered.",
  // Only reachable on reveal since #2: commit takes a hash, not a guess.
  InvalidGuess: () =>
    "This locked-in guess isn't 1–3, so it can't be revealed and counts as a loss.",
  CooldownActive: ([nextPlayAt], nowMs) => cooldownMessage(nextPlayAt, nowMs),
  // Commit–reveal (#2, #18).
  NoPendingCommit: () =>
    "There's no locked-in guess to reveal. It may already be revealed; reload the page to see your result.",
  RevealTooEarly: () =>
    "Your guess was locked in this block. Try revealing again once the next block is mined.",
  RevealWindowClosed: () =>
    "It's too late to reveal this guess, so this play counts as a loss. You can play again once your cooldown ends.",
  CommitMismatch: () =>
    "The guess saved in this browser doesn't match the one you locked in, so it can't be revealed here. If you locked it in from another device or browser, reveal it there.",
  // Unreachable on Ethereum L1 inside the reveal window; retrying can't help.
  BlockhashUnavailable: () =>
    "This round can't be resolved, so it counts as a loss. You can play again once your cooldown ends.",
  ZeroCommit: () => "Pick your number and lock it in again.",
  ReceiverNotMember: () => "This address isn't a registered member.",
  InsufficientPoints: ([have, need]) =>
    `You need ${need} points but have ${have}.`,
  TshirtAlreadyClaimed: () => "You've already claimed your T-shirt.",
  ZeroAmount: () => "Enter a whole number of points greater than 0.",
  SelfTransfer: () => "You can't send points to yourself.",
};

function cooldownMessage(nextPlayAt: bigint, nowMs: number): string {
  const secondsLeft = Number(nextPlayAt) - Math.floor(nowMs / 1000);
  if (secondsLeft <= 0) return "Your cooldown just ended. Try again.";
  if (secondsLeft < 60) return "You can play again in less than a minute.";
  // Round up so the message never promises a play before it's allowed.
  const totalMinutes = Math.ceil(secondsLeft / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const left =
    hours === 0 ? `${minutes}m` : minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
  return `You can play again in ${left}.`;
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

// Also shown on the read path (usePlayerData), so it doesn't say "transaction".
const UNKNOWN_REVERT =
  "The contract returned an error this app doesn't recognize. Try refreshing the page.";

function revertMessage(
  revert: ContractFunctionRevertedError,
  nowMs: number,
): string | undefined {
  const name = revert.data?.errorName;
  if (name !== undefined && isScoreSystemError(name)) {
    const args = revert.data?.args ?? [];
    // viem always decodes every arg today; without this check a malformed
    // decode would render "NaNm" or "undefined" through the cast below.
    if (args.length !== argCount(name)) return UNKNOWN_REVERT;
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
  // A selector the ABI doesn't know (a stale abi.ts is the usual cause):
  // viem's message would show it as hex. The original error is logged by
  // useTransaction (writes) and by the shared query client (reads).
  if (revert.signature) return UNKNOWN_REVERT;
  // Revert data that didn't decode (e.g. a known selector with cut-off args):
  // viem keeps the decode failure as the cause, which would otherwise read as
  // an outdated deployment in isOlderContract.
  if (revert.raw && revert.raw !== "0x") return UNKNOWN_REVERT;
  return undefined;
}

// True when the user dismissed the wallet prompt (the only way a write is
// "rejected" rather than "failed").
export function isUserRejection(error: unknown): boolean {
  return (
    error instanceof BaseError &&
    Boolean(error.walk((e) => e instanceof UserRejectedRequestError))
  );
}

// Turns viem's verbose errors into a short message fit for the UI.
// `nowMs` is the time used for countdowns, injectable for tests.
// Pure, because it runs during render (usePlayerData): logging the original
// error is the caller's job (useTransaction does console.error).
export function getErrorMessage(error: unknown, nowMs = Date.now()): string {
  if (error instanceof BaseError) {
    const revert = error.walk(
      (e) => e instanceof ContractFunctionRevertedError,
    );
    if (revert instanceof ContractFunctionRevertedError) {
      const message = revertMessage(revert, nowMs);
      if (message !== undefined) return message;
    }
    if (isUserRejection(error)) {
      return "Transaction rejected in wallet.";
    }
    if (isChainUnreachable(error)) {
      return "Can't reach the chain. Check that the node is running.";
    }
    if (isOlderContract(error)) {
      return "The contract at this address doesn't match this app. Check the contract address.";
    }
    return error.shortMessage;
  }
  // Only the app's own copy: any other Error's text (a bug, a library's
  // internals) isn't written for users and may expose details.
  if (error instanceof UserFacingError && error.message.trim()) {
    return error.message;
  }
  return "Something went wrong.";
}

// The deployed contract doesn't match abi.ts: a function it lacks returns no
// data, and an older return shape is too short to decode. Usually the env
// still points at a deployment from before a breaking change (e.g. #6's
// PlayerView), or at an address with no contract at all.
function isOlderContract(error: BaseError): boolean {
  return Boolean(
    error.walk(
      (e) =>
        e instanceof ContractFunctionZeroDataError ||
        e instanceof AbiDecodingZeroDataError ||
        e instanceof AbiDecodingDataSizeTooSmallError ||
        // viem doesn't export this class from its entry point; the name is
        // set on the instance (`name = 'PositionOutOfBoundsError'`).
        (e instanceof BaseError && e.name === "PositionOutOfBoundsError"),
    ),
  );
}

// An error whose message is written for users and safe to show as is.
// Throw it for the app's own failures (e.g. "Connect your wallet first").
export class UserFacingError extends Error {
  override name = "UserFacingError";
}

// True when the RPC node didn't answer at all (not running, wrong URL, or
// too slow), as opposed to answering with an error. viem wraps the transport
// error inside the contract call error, so look through the cause chain.
export function isChainUnreachable(error: unknown): boolean {
  if (!(error instanceof BaseError)) return false;
  return Boolean(
    error.walk(
      (e) =>
        e instanceof TimeoutError ||
        // viem also throws this for HTTP error statuses (401, 429, 502...):
        // then a server did answer, so only a missing status means no answer.
        (e instanceof HttpRequestError && e.status === undefined),
    ),
  );
}

// A message next to the connect button. "info" is for outcomes the user
// chose or can fix in the wallet; "error" is for real failures.
export type WalletNotice = { tone: "info" | "error"; text: string };

export function getConnectNotice(error: unknown): WalletNotice {
  if (
    error instanceof BaseError &&
    error.walk((e) => e instanceof UserRejectedRequestError)
  ) {
    return {
      tone: "info",
      text: "Connection cancelled in your wallet. Connect again when you're ready.",
    };
  }
  // EIP-1193 -32002: MetaMask already shows a connect prompt, often hidden
  // behind the browser window, and ignores new requests until it's answered.
  if (
    error instanceof BaseError &&
    error.walk((e) => e instanceof ResourceUnavailableRpcError)
  ) {
    return {
      tone: "info",
      text: "Your wallet already has a connection request open. Check your wallet.",
    };
  }
  return {
    tone: "error",
    text: `Couldn't connect your wallet: ${getErrorMessage(error)}`,
  };
}

// A message next to the Switch network button, like getConnectNotice.
// `appNetwork` names the chain the app runs on.
export function getSwitchNotice(error: unknown, appNetwork: string): WalletNotice {
  if (isUserRejection(error)) {
    return {
      tone: "info",
      text: `Network switch cancelled in your wallet. Switch to ${appNetwork} to send transactions.`,
    };
  }
  // EIP-1193 -32002: a prompt is already open in the wallet.
  if (
    error instanceof BaseError &&
    error.walk((e) => e instanceof ResourceUnavailableRpcError)
  ) {
    return {
      tone: "info",
      text: "Your wallet already has a request open. Check your wallet.",
    };
  }
  return {
    tone: "error",
    text: `Couldn't switch networks: ${getErrorMessage(error)}`,
  };
}

// The wallet approved the switch but is still on another network, or wouldn't
// say which: the banner stays, with this next to the button.
export function getSwitchUnconfirmedNotice(appNetwork: string): WalletNotice {
  return {
    tone: "error",
    text: `Your wallet didn't switch networks. Try again, or switch to ${appNetwork} in your wallet.`,
  };
}
