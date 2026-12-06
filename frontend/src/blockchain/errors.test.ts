import {
  BaseError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  createPublicClient,
  decodeFunctionResult,
  encodeAbiParameters,
  encodeErrorResult,
  type Hex,
  http,
  ResourceUnavailableRpcError,
  TimeoutError,
  UserRejectedRequestError,
  zeroHash,
} from 'viem';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { scoreSystemAbi } from './abi';
import {
  getConnectNotice,
  getErrorMessage,
  isChainUnreachable,
  isUserRejection,
  UserFacingError,
} from './errors';

// A revert as viem reports it from simulateContract: the decoded revert,
// wrapped in the execution error for the function that was called.
// `tamper` edits the decoded revert, to simulate data viem never produces today.
function revertWithData(
  data: Hex,
  tamper?: (revert: ContractFunctionRevertedError) => void,
) {
  const revert = new ContractFunctionRevertedError({
    abi: scoreSystemAbi,
    data,
    functionName: 'transferPoints',
  });
  tamper?.(revert);
  return new ContractFunctionExecutionError(revert, {
    abi: scoreSystemAbi,
    functionName: 'transferPoints',
    args: ['0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC', 20n],
  });
}

// A revert with a plain `revert("...")` string, as older contracts do.
function revertWith(reason: string) {
  return revertWithData(
    encodeErrorResult({
      abi: [
        {
          type: 'error',
          name: 'Error',
          inputs: [{ name: 'message', type: 'string' }],
        },
      ],
      errorName: 'Error',
      args: [reason],
    }),
  );
}

// A revert with one of ScoreSystem's custom errors, encoded from the real ABI.
// Names and args come from it.each tables, so they're loosely typed here;
// encodeErrorResult still throws if they don't match the ABI.
function revertWithCustom(errorName: string, args: readonly unknown[] = []) {
  return revertWithData(
    encodeErrorResult({
      abi: scoreSystemAbi,
      errorName,
      args,
    } as Parameters<typeof encodeErrorResult>[0]),
  );
}

// 2026-01-01T12:00:00Z, in ms and in seconds.
const NOW_MS = 1_767_268_800_000;
const NOW_S = BigInt(NOW_MS / 1000);
const MEMBER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('getErrorMessage: ScoreSystem custom errors', () => {
  it.each([
    ['OwnableUnauthorizedAccount', [MEMBER], 'Only the admin can do this.'],
    ['OwnableInvalidOwner', [MEMBER], "That address can't become the admin."],
    ['GrantTooLarge', [51n, 50n], 'You can award at most 50 points at a time.'],
    ['RenounceDisabled', [], "Admin rights can't be given up, only handed over."],
    ['NotRegistered', [], 'Register in your profile first.'],
    ['AlreadyRegistered', [], "You're already registered."],
    ['InvalidGuess', [4n], "This locked-in guess isn't 1–3, so it can't be revealed and counts as a loss."],
    ['ReceiverNotMember', [MEMBER], "This address isn't a registered member."],
    ['InsufficientPoints', [10n, 20n], 'You need 20 points but have 10.'],
    ['InsufficientPoints', [49n, 50n], 'You need 50 points but have 49.'],
    ['TshirtAlreadyClaimed', [], "You've already claimed your T-shirt."],
    ['ZeroAmount', [], 'Enter a whole number of points greater than 0.'],
    ['SelfTransfer', [], "You can't send points to yourself."],
    ['ZeroCommit', [], 'Pick your number and lock it in again.'],
    [
      'NoPendingCommit',
      [],
      "There's no locked-in guess to reveal. It may already be revealed; reload the page to see your result.",
    ],
    [
      'RevealTooEarly',
      [41n],
      'Your guess was locked in this block. Try revealing again once the next block is mined.',
    ],
    [
      'RevealWindowClosed',
      [296n],
      "It's too late to reveal this guess, so this play counts as a loss. You can play again once your cooldown ends.",
    ],
    [
      'CommitMismatch',
      [],
      "The guess saved in this browser doesn't match the one you locked in, so it can't be revealed here. If you locked it in from another device or browser, reveal it there.",
    ],
    [
      'BlockhashUnavailable',
      [],
      "This round can't be resolved, so it counts as a loss. You can play again once your cooldown ends.",
    ],
  ])('%s(%o) → %s', (name, args, message) => {
    expect(getErrorMessage(revertWithCustom(name, args), NOW_MS)).toBe(message);
  });

  it.each([
    [3n * 3600n + 12n * 60n, 'You can play again in 3h 12m.'],
    // Rounds up, so the countdown never says "now" too early.
    [3n * 3600n + 11n * 60n + 1n, 'You can play again in 3h 12m.'],
    [24n * 3600n, 'You can play again in 24h.'],
    [5n * 60n, 'You can play again in 5m.'],
    [30n, 'You can play again in less than a minute.'],
    // The chain's clock can run ahead of ours.
    [0n, 'Your cooldown just ended. Try again.'],
    [-90n, 'Your cooldown just ended. Try again.'],
  ])('CooldownActive %ss ahead → %s', (secondsAhead, message) => {
    const error = revertWithCustom('CooldownActive', [NOW_S + secondsAhead]);
    expect(getErrorMessage(error, NOW_MS)).toBe(message);
  });

  it('uses the current time when none is given', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW_MS);
    const error = revertWithCustom('CooldownActive', [NOW_S + 3600n]);
    expect(getErrorMessage(error)).toBe('You can play again in 1h.');
  });

  it.each([
    ['CooldownActive', [NOW_S + 60n]],
    ['InsufficientPoints', [10n, 20n]],
  ])('falls back when %s arrives without its args', (name, args) => {
    const error = revertWithData(
      encodeErrorResult({
        abi: scoreSystemAbi,
        errorName: name,
        args,
      } as Parameters<typeof encodeErrorResult>[0]),
      (revert) => {
        Object.assign(revert, { data: { ...revert.data, args: [] } });
      },
    );
    const message = getErrorMessage(error, NOW_MS);
    expect(message).toBe("The contract returned an error this app doesn't recognize. Try refreshing the page.");
    expect(message).not.toMatch(/NaN|undefined/);
  });

  it('finds the custom error when viem wraps it in a call error', () => {
    const inner = revertWithCustom('ZeroAmount');
    const outer = new BaseError('Execution reverted', { cause: inner });
    expect(getErrorMessage(outer)).toBe('Enter a whole number of points greater than 0.');
  });

  it('never shows a raw selector for an error the ABI does not know', () => {
    const message = getErrorMessage(revertWithData('0xdeadbeef'));
    expect(message).toBe("The contract returned an error this app doesn't recognize. Try refreshing the page.");
    expect(message).not.toMatch(/0x/i);
  });

  it('has a message for every error in the ABI', () => {
    const names = scoreSystemAbi
      .filter((item) => item.type === 'error')
      .map((item) => item.name);
    // Deliberately pinned: adding a contract error should be a conscious
    // change here too, not only a new entry in the message table.
    // 18: #2 added NoPendingCommit, RevealTooEarly, RevealWindowClosed,
    // CommitMismatch and BlockhashUnavailable; 19: ZeroCommit (#2 review).
    expect(names).toHaveLength(19);
    for (const name of names) {
      const item = scoreSystemAbi.find(
        (entry) => entry.type === 'error' && entry.name === name,
      );
      // Zero-valued args of the right type, enough to encode the error.
      const args = item && 'inputs' in item
        ? item.inputs.map((input) => (input.type === 'address' ? MEMBER : 0n))
        : [];
      const message = getErrorMessage(revertWithCustom(name, args), NOW_MS);
      expect(message, name).not.toMatch(/0x|revert|signature/i);
      expect(message, name).not.toBe("The contract returned an error this app doesn't recognize. Try refreshing the page.");
    }
  });
});

describe('getErrorMessage', () => {
  it("shows the contract's revert reason", () => {
    expect(getErrorMessage(revertWith('Not enough points'))).toBe(
      'Not enough points',
    );
  });

  it('explains a rejected wallet prompt in plain words', () => {
    const error = new UserRejectedRequestError(new Error('User denied'));
    expect(getErrorMessage(error)).toBe('Transaction rejected in wallet.');
  });

  it('finds a wallet rejection wrapped in a contract call error', () => {
    const error = new ContractFunctionExecutionError(
      new UserRejectedRequestError(new Error('User denied')),
      { abi: scoreSystemAbi, functionName: 'buyTshirt', args: [] },
    );
    expect(getErrorMessage(error)).toBe('Transaction rejected in wallet.');
  });

  it('describes a revert that has no reason', () => {
    const error = new ContractFunctionExecutionError(
      new ContractFunctionRevertedError({
        abi: scoreSystemAbi,
        functionName: 'buyTshirt',
      }),
      { abi: scoreSystemAbi, functionName: 'buyTshirt', args: [] },
    );
    expect(getErrorMessage(error)).toMatch(/buyTshirt.*reverted/);
  });

  it("falls back to viem's short message for other viem errors", () => {
    const error = new BaseError('Something short', {
      details: 'long technical details',
    });
    expect(getErrorMessage(error)).toBe('Something short');
  });

  it('never shows a blank message for an Error without text', () => {
    expect(getErrorMessage(new Error(''))).toBe('Something went wrong.');
    expect(getErrorMessage(new Error('  '))).toBe('Something went wrong.');
  });

  it("uses the message of the app's own UserFacingError", () => {
    expect(getErrorMessage(new UserFacingError('Connect your wallet first'))).toBe(
      'Connect your wallet first',
    );
  });

  // Raw text from a bug or a third-party library (e.g. "Cannot read
  // properties of undefined") isn't written for users, so it never reaches
  // the screen; the original is still logged by the caller.
  it('never shows the raw text of any other Error', () => {
    expect(getErrorMessage(new Error('internal detail at foo.ts:12'))).toBe(
      'Something went wrong.',
    );
    expect(getErrorMessage(new TypeError('x is undefined'))).toBe(
      'Something went wrong.',
    );
  });

  it('has no side effects, since it runs during render', () => {
    const warn = vi.spyOn(console, 'warn');
    const error = vi.spyOn(console, 'error');
    getErrorMessage(revertWithData('0xdeadbeef'));
    getErrorMessage(new Error(''));
    getErrorMessage(
      revertWithCustom('ZeroAmount', []),
    );
    // A known error with missing args: the path that used to warn.
    getErrorMessage(
      revertWithData(
        encodeErrorResult({
          abi: scoreSystemAbi,
          errorName: 'CooldownActive',
          args: [NOW_S],
        }),
        (revert) => {
          Object.assign(revert, { data: { ...revert.data, args: [] } });
        },
      ),
      NOW_MS,
    );
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('has a generic message for anything else', () => {
    expect(getErrorMessage('boom')).toBe('Something went wrong.');
    expect(getErrorMessage(undefined)).toBe('Something went wrong.');
  });
});

// The error viem really throws for a read whose fetch fails: viem's own
// transport wraps it, so these tests pin viem's wrapping rather than a
// hand-built guess at it. fetch is stubbed, so nothing touches the network.
async function readErrorWhenFetch(
  fetchImpl: () => Promise<Response>,
): Promise<unknown> {
  vi.stubGlobal('fetch', vi.fn(fetchImpl));
  const client = createPublicClient({
    transport: http('http://127.0.0.1:8545', { retryCount: 0 }),
  });
  try {
    await client.readContract({
      address: MEMBER,
      abi: scoreSystemAbi,
      functionName: 'owner',
    });
  } catch (error) {
    return error;
  }
  throw new Error('expected the read to fail');
}

// What fetch does when nothing listens on the port.
const unreachableReadError = () =>
  readErrorWhenFetch(() => Promise.reject(new TypeError('fetch failed')));

describe('isChainUnreachable', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('recognizes a read against a node that is not running', async () => {
    expect(isChainUnreachable(await unreachableReadError())).toBe(true);
  });

  // viem throws HttpRequestError for these too, but a server did answer:
  // a proxy, rate limiter or auth problem, not a node that's down.
  it.each([401, 429, 500, 502])('is false when the RPC answered with HTTP %i', async (status) => {
    const error = await readErrorWhenFetch(async () =>
      new Response('error', { status }),
    );
    expect(error).toBeInstanceOf(BaseError);
    expect(isChainUnreachable(error)).toBe(false);
  });

  it('recognizes a request that timed out', () => {
    const error = new TimeoutError({ body: {}, url: 'http://127.0.0.1:8545' });
    expect(isChainUnreachable(error)).toBe(true);
  });

  it('is false for a revert, a wallet rejection or anything else', () => {
    expect(isChainUnreachable(revertWithCustom('ZeroAmount'))).toBe(false);
    expect(
      isChainUnreachable(new UserRejectedRequestError(new Error('User denied'))),
    ).toBe(false);
    expect(isChainUnreachable(new Error('boom'))).toBe(false);
    expect(isChainUnreachable(undefined)).toBe(false);
  });
});

describe('getErrorMessage: unreachable node', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('says the chain is unreachable instead of "HTTP request failed"', async () => {
    expect(getErrorMessage(await unreachableReadError())).toBe(
      "Can't reach the chain. Check that the node is running.",
    );
  });
});

describe('getConnectNotice', () => {
  it('reads a rejected connect prompt as calm information, not an error', () => {
    const error = new UserRejectedRequestError(new Error('User denied'));
    expect(getConnectNotice(error)).toEqual({
      tone: 'info',
      text: "Connection cancelled in your wallet. Connect again when you're ready.",
    });
  });

  it('points to a connect request already waiting in the wallet', () => {
    const error = new ResourceUnavailableRpcError(new Error('Already processing'));
    expect(getConnectNotice(error)).toEqual({
      tone: 'info',
      text: 'Your wallet already has a connection request open. Check your wallet.',
    });
  });

  it('reports any other failure as an error, in plain words', () => {
    expect(
      getConnectNotice(new UserFacingError('No wallet account connected')),
    ).toEqual({
      tone: 'error',
      text: "Couldn't connect your wallet: No wallet account connected",
    });
  });

  it("doesn't show a raw error's text", () => {
    expect(getConnectNotice(new Error('provider internals'))).toEqual({
      tone: 'error',
      text: "Couldn't connect your wallet: Something went wrong.",
    });
  });
});

describe('isUserRejection', () => {
  it('finds a rejection nested in the cause chain', () => {
    const error = new ContractFunctionExecutionError(
      new UserRejectedRequestError(new Error('User denied')),
      { abi: scoreSystemAbi, functionName: 'buyTshirt', args: [] },
    );
    expect(isUserRejection(error)).toBe(true);
  });

  it('is false for a plain Error', () => {
    expect(isUserRejection(new Error('User denied'))).toBe(false);
  });

  it('is false for a viem error without a rejection', () => {
    expect(isUserRejection(new BaseError('Something short'))).toBe(false);
  });

  it('is false for values that are not errors', () => {
    expect(isUserRejection('rejected')).toBe(false);
    expect(isUserRejection(undefined)).toBe(false);
    expect(isUserRejection({ code: 4001 })).toBe(false);
  });
});

// A frontend pointed at an older deployment: the call returns nothing (the
// function doesn't exist there) or a shorter tuple than this ABI expects.
describe('getErrorMessage: contract older than the app', () => {
  const STALE =
    "The contract at this address doesn't match this app. Check the contract address.";

  function asReadError(cause: BaseError) {
    return new ContractFunctionExecutionError(cause, {
      abi: scoreSystemAbi,
      functionName: 'getPlayerData',
      args: ['0x70997970C51812dc3A010C7d01b50e0d17dc79C8'],
    });
  }

  it('explains a function the deployed contract does not have', () => {
    const error = asReadError(
      new ContractFunctionZeroDataError({ functionName: 'WIN_REWARD' }),
    );
    expect(getErrorMessage(error)).toBe(STALE);
  });

  it('explains player data in the pre-v2 four-value shape', () => {
    const oldShape = encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'bool' }, { type: 'bool' }, { type: 'uint256' }],
      [10n, true, false, 0n],
    );
    let decodeError: unknown;
    try {
      decodeFunctionResult({
        abi: scoreSystemAbi,
        functionName: 'getPlayerData',
        data: oldShape,
      });
    } catch (err) {
      decodeError = err;
    }
    expect(decodeError).toBeInstanceOf(BaseError);
    expect(getErrorMessage(asReadError(decodeError as BaseError))).toBe(STALE);
  });

  it('does not relabel a contract error whose arguments are cut off', () => {
    // A known selector with truncated args: viem keeps the decode failure as
    // the revert's cause, which must not read as an outdated deployment.
    const full = encodeErrorResult({
      abi: scoreSystemAbi,
      errorName: 'CooldownActive',
      args: [1n],
    });
    const truncated = full.slice(0, 10 + 32) as Hex;
    const error = new ContractFunctionExecutionError(
      new ContractFunctionRevertedError({
        abi: scoreSystemAbi,
        data: truncated,
        functionName: 'commit',
      }),
      { abi: scoreSystemAbi, functionName: 'commit', args: [zeroHash] },
    );
    const message = getErrorMessage(error);
    expect(message).not.toBe(STALE);
    expect(message).toBe(
      "The contract returned an error this app doesn't recognize. Try refreshing the page.",
    );
  });
});
