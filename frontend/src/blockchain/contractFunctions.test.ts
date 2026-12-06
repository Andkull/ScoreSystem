import {
  encodeAbiParameters,
  encodeEventTopics,
  formatTransactionRequest,
  TransactionReceiptNotFoundError,
  WaitForTransactionReceiptTimeoutError,
  type Address,
  type Hash,
  type Log,
  type ReplacementReturnType,
  type TransactionReceipt,
} from 'viem';
import { parseAccount } from 'viem/accounts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COMMIT_GAS,
  commitGuess,
  findTransactionReceipt,
  getLatestBlockNumber,
  readGameResult,
  registerPlayer,
  REVEAL_GAS,
  revealGuess,
  watchPlayerChanges,
} from './contractFunctions';
import {
  appSecretScope,
  commitHashOf,
  findCommitSecret,
  saveCommitSecret,
  secretsStorageKey,
} from './commitSecrets';
import { scoreSystemAbi } from './abi';
import { getErrorMessage, UserFacingError } from './errors';
import { userRejection } from '../test/tx';
import {
  ReceiptUnavailableError,
  ResultUnreadableError,
  TransactionReplacedError,
  TransactionRevertedError,
} from './txErrors';
import { getWalletClient, publicClient } from './viem';

vi.mock('./contract', () => ({
  scoreSystemAddress: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
}));
vi.mock('./viem', () => ({
  publicClient: {
    simulateContract: vi.fn(),
    waitForTransactionReceipt: vi.fn(),
    getTransactionReceipt: vi.fn(),
    getTransaction: vi.fn(),
    getBlockNumber: vi.fn(),
    watchContractEvent: vi.fn(),
  },
  getWalletClient: vi.fn(),
}));

const CONTRACT: Address = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const ACCOUNT: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const OTHER: Address = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const SENT = {
  hash: `0x${'ab'.repeat(32)}`,
  from: ACCOUNT,
  nonce: 7,
  to: CONTRACT,
  input: '0x1aa3a008',
  value: 0n,
};
const HASH: Hash = `0x${'ab'.repeat(32)}`;
const SPED_UP: Hash = `0x${'cd'.repeat(32)}`;

const REVERTED_COPY = 'The transaction failed on-chain, so nothing changed.';

function receipt(overrides: Partial<TransactionReceipt> = {}) {
  return {
    status: 'success',
    logs: [],
    transactionHash: HASH,
    ...overrides,
  } as TransactionReceipt;
}

// A GamePlayed event for a guess of 2, as `address` would emit it.
function gamePlayedLog(address: Address, won: boolean, correct: bigint) {
  return {
    address,
    topics: encodeEventTopics({
      abi: scoreSystemAbi,
      eventName: 'GamePlayed',
      args: { player: ACCOUNT },
    }),
    data: encodeAbiParameters(
      [{ type: 'bool' }, { type: 'uint256' }, { type: 'uint256' }],
      [won, 2n, correct],
    ),
  } as unknown as Log<bigint, number, false>;
}

// Simulates the wallet replacing the transaction while it is awaited.
function replacedWith(reason: ReplacementReturnType['reason'], mined: TransactionReceipt) {
  vi.mocked(publicClient.waitForTransactionReceipt).mockImplementation(
    async ({ onReplaced }) => {
      onReplaced?.({
        reason,
        replacedTransaction: { hash: HASH },
        transaction: { hash: SPED_UP },
        transactionReceipt: mined,
      } as never);
      return mined;
    },
  );
}

describe('contract writes', () => {
  beforeEach(() => {
    vi.mocked(getWalletClient).mockReturnValue({
      getAddresses: vi.fn(async () => [ACCOUNT]),
      writeContract: vi.fn(async () => HASH),
    } as never);
    vi.mocked(publicClient.simulateContract).mockResolvedValue({
      request: {},
    } as never);
    vi.mocked(publicClient.getTransaction).mockResolvedValue(SENT as never);
  });

  it("refuses to send when the wallet's account isn't the one on screen", async () => {
    const writeContract = vi.fn(async () => HASH);
    vi.mocked(getWalletClient).mockReturnValue({
      getAddresses: vi.fn(async () => [OTHER]),
      writeContract,
    } as never);

    const error = await registerPlayer(ACCOUNT).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UserFacingError);
    expect(getErrorMessage(error)).toBe(
      'Your wallet switched accounts. Try again.',
    );
    expect(publicClient.simulateContract).not.toHaveBeenCalled();
    expect(writeContract).not.toHaveBeenCalled();
  });

  it('sends from the account on screen, whatever its letter case', async () => {
    vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(receipt());
    const lower = ACCOUNT.toLowerCase() as Address;

    await registerPlayer(lower);
    expect(publicClient.simulateContract).toHaveBeenCalledWith(
      expect.objectContaining({ account: ACCOUNT }),
    );
  });

  it('waits with the sender and nonce, so a dropped replaced transaction is still found', async () => {
    vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(receipt());

    await registerPlayer(ACCOUNT);
    expect(publicClient.getTransaction).toHaveBeenCalledWith({ hash: HASH });
    expect(publicClient.waitForTransactionReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        hash: HASH,
        replacement: {
          from: ACCOUNT,
          nonce: 7,
          to: CONTRACT,
          input: '0x1aa3a008',
          value: 0n,
        },
      }),
    );
  });

  describe('looking up the sent transaction', () => {
    // The retries back off with timers; only those are faked.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout'] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('retries a lookup the node answers before it has the transaction', async () => {
      vi.mocked(publicClient.getTransaction)
        .mockRejectedValueOnce(new Error('not found'))
        .mockResolvedValueOnce(SENT as never);
      vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(receipt());

      const sent = registerPlayer(ACCOUNT);
      await vi.runAllTimersAsync();
      await sent;
      expect(publicClient.getTransaction).toHaveBeenCalledTimes(2);
      expect(publicClient.waitForTransactionReceipt).toHaveBeenCalledWith(
        expect.objectContaining({ replacement: expect.objectContaining({ nonce: 7 }) }),
      );
    });

    it("still waits by hash when the sent transaction can't be looked up, and says so", async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const mined = receipt();
      vi.mocked(publicClient.getTransaction).mockRejectedValue(new Error('not found'));
      vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(mined);
      const onSubmitted = vi.fn();

      const sent = registerPlayer(ACCOUNT, onSubmitted);
      await vi.runAllTimersAsync();
      await expect(sent).resolves.toBe(mined);
      expect(publicClient.getTransaction).toHaveBeenCalledTimes(3);
      expect(onSubmitted).toHaveBeenCalledExactlyOnceWith(HASH);
      const [args] = vi.mocked(publicClient.waitForTransactionReceipt).mock.calls[0]!;
      expect(args).not.toHaveProperty('replacement');
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining("Couldn't look up the sent transaction"),
        HASH,
        expect.any(Error),
      );
    });
  });

  // viem sends eth_sendTransaction with `from` taken from request.account
  // (formatTransactionRequest), so pinning the account in the simulated
  // request is what keeps the wallet from sending as another account.
  // simulateContract is mocked here to echo `account` into `request`, which
  // is what real viem does (viem/actions/public/simulateContract.ts:183):
  // this test proves the write passes that request on unchanged.
  it('passes the simulated request (assumed pinned by viem) to the wallet unchanged', async () => {
    vi.mocked(publicClient.simulateContract).mockImplementation(
      async ({ account }) => ({ request: { account } }) as never,
    );
    const getAddresses = vi
      .fn()
      .mockResolvedValueOnce([ACCOUNT])
      // The wallet switches after the check: nothing re-reads it before sending.
      .mockResolvedValue([OTHER]);
    const writeContract = vi.fn(async () => HASH);
    vi.mocked(getWalletClient).mockReturnValue({ getAddresses, writeContract } as never);
    vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(receipt());

    await registerPlayer(ACCOUNT);
    expect(getAddresses).toHaveBeenCalledOnce();
    expect(writeContract).toHaveBeenCalledWith(
      expect.objectContaining({ account: ACCOUNT }),
    );
  });

  it('relies on viem turning the pinned account into the sent `from`', () => {
    const request = formatTransactionRequest({
      account: parseAccount(ACCOUNT),
    } as never);
    expect(request.from).toBe(ACCOUNT);
  });

  it('reports the hash once sent, then returns the receipt', async () => {
    const mined = receipt();
    vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(mined);
    const onSubmitted = vi.fn();

    await expect(registerPlayer(ACCOUNT, onSubmitted)).resolves.toBe(mined);
    expect(onSubmitted).toHaveBeenCalledExactlyOnceWith(HASH);
  });

  it('keeps the hash and receipt when the transaction reverts on chain', async () => {
    const reverted = receipt({ status: 'reverted' });
    vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(reverted);

    const error = await registerPlayer(ACCOUNT).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TransactionRevertedError);
    expect(error).toMatchObject({
      hash: HASH,
      receipt: reverted,
      cause: reverted,
      message: REVERTED_COPY,
    });
    // App copy, so it isn't replaced by the generic fallback.
    expect(getErrorMessage(error)).toBe(REVERTED_COPY);
  });

  it("tells a receipt that couldn't be fetched apart from a revert", async () => {
    const timeout = new WaitForTransactionReceiptTimeoutError({ hash: HASH });
    vi.mocked(publicClient.waitForTransactionReceipt).mockRejectedValue(timeout);

    const error = await registerPlayer(ACCOUNT).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReceiptUnavailableError);
    expect(error).not.toBeInstanceOf(TransactionRevertedError);
    expect(error).toMatchObject({ hash: HASH, cause: timeout });
    expect((error as Error).message).toMatch(/couldn't confirm the transaction yet/);
    expect(getErrorMessage(error)).toBe((error as Error).message);
  });

  it.each(['cancelled', 'replaced'] as const)(
    'fails, showing the transaction that ran instead, when the wallet %s it',
    async (reason) => {
      replacedWith(reason, receipt({ transactionHash: SPED_UP }));

      const error = await registerPlayer(ACCOUNT).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TransactionReplacedError);
      expect(error).toMatchObject({ hash: SPED_UP, replacedHash: HASH });
      expect(getErrorMessage(error)).toBe(
        "This transaction was cancelled or replaced in your wallet, so it didn't go through.",
      );
    },
  );

  it('follows a sped-up transaction as the same one, under its new hash', async () => {
    const mined = receipt({ transactionHash: SPED_UP });
    replacedWith('repriced', mined);
    const onSubmitted = vi.fn();

    await expect(registerPlayer(ACCOUNT, onSubmitted)).resolves.toBe(mined);
    expect(onSubmitted).toHaveBeenNthCalledWith(1, HASH);
    expect(onSubmitted).toHaveBeenNthCalledWith(2, SPED_UP);
  });

  it('reports a sped-up revert under the new hash', async () => {
    replacedWith('repriced', receipt({ status: 'reverted', transactionHash: SPED_UP }));

    const error = await registerPlayer(ACCOUNT).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TransactionRevertedError);
    expect(error).toMatchObject({ hash: SPED_UP });
  });
});

describe('findTransactionReceipt', () => {
  it('returns the receipt once mined', async () => {
    const mined = receipt();
    vi.mocked(publicClient.getTransactionReceipt).mockResolvedValue(mined);
    await expect(findTransactionReceipt(HASH)).resolves.toBe(mined);
    expect(publicClient.getTransactionReceipt).toHaveBeenCalledWith({ hash: HASH });
  });

  it('returns undefined while there is no receipt yet', async () => {
    vi.mocked(publicClient.getTransactionReceipt).mockRejectedValue(
      new TransactionReceiptNotFoundError({ hash: HASH }),
    );
    await expect(findTransactionReceipt(HASH)).resolves.toBeUndefined();
  });

  it('passes other failures on', async () => {
    const rpcDown = new Error('fetch failed');
    vi.mocked(publicClient.getTransactionReceipt).mockRejectedValue(rpcDown);
    await expect(findTransactionReceipt(HASH)).rejects.toBe(rpcDown);
  });
});

describe('readGameResult', () => {
  it('says the game was played when the receipt has no GamePlayed event', () => {
    expect(() => readGameResult(receipt())).toThrow(ResultUnreadableError);
  });

  it('reads the GamePlayed event of this contract only', () => {
    const logs = [
      gamePlayedLog(OTHER, true, 2n),
      gamePlayedLog(CONTRACT, false, 3n),
    ];
    expect(readGameResult(receipt({ logs }))).toEqual({
      won: false,
      guessedNumber: 2n,
      correctNumber: 3n,
    });
  });

  it("ignores another contract's GamePlayed event", () => {
    const logs = [gamePlayedLog(OTHER, true, 2n)];
    expect(() => readGameResult(receipt({ logs }))).toThrow(ResultUnreadableError);
  });
});

// The secret when found, else undefined.
function secretOf(...args: Parameters<typeof findCommitSecret>) {
  const lookup = findCommitSecret(...args);
  return lookup.status === 'found' ? lookup.secret : undefined;
}

describe('commit–reveal', () => {
  const SALT: Hash = `0x${'5a'.repeat(32)}`;
  const OLD_SALT: Hash = `0x${'4b'.repeat(32)}`;
  const scope = appSecretScope(ACCOUNT);
  let writeContract: ReturnType<typeof vi.fn>;

  // The one secret saved for ACCOUNT, as stored.
  function savedEntries(): Record<string, { guess: number; salt: Hash }> {
    return JSON.parse(localStorage.getItem(secretsStorageKey(scope)) ?? '{}');
  }

  beforeEach(() => {
    writeContract = vi.fn(async () => HASH);
    vi.mocked(getWalletClient).mockReturnValue({
      getAddresses: vi.fn(async () => [ACCOUNT]),
      writeContract,
    } as never);
    // Echoes its parameters into `request`, as real viem does, so what is
    // sent can be checked against what was simulated.
    vi.mocked(publicClient.simulateContract).mockImplementation(
      async (params) => ({ request: { ...params } }) as never,
    );
    vi.mocked(publicClient.getTransaction).mockResolvedValue(SENT as never);
  });

  describe('commitGuess', () => {
    it('commits the hash of the guess and a salt it saved first', async () => {
      vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(receipt());
      // At send time the secret must already be stored.
      let storedAtSend: Record<string, unknown> | undefined;
      writeContract.mockImplementation(async () => {
        storedAtSend = savedEntries();
        return HASH;
      });
      const onSubmitted = vi.fn();

      const committed = await commitGuess(ACCOUNT, 2n, onSubmitted);

      const entries = savedEntries();
      const [hash] = Object.keys(entries);
      const { guess, salt } = entries[hash!]!;
      expect(guess).toBe(2);
      expect(commitHashOf(2n, salt, ACCOUNT)).toBe(hash);
      expect(committed).toBe(hash);
      expect(storedAtSend).toEqual(entries);
      expect(publicClient.simulateContract).toHaveBeenCalledWith(
        expect.objectContaining({ functionName: 'commit', args: [hash], account: ACCOUNT }),
      );
      expect(writeContract).toHaveBeenCalledWith(
        expect.objectContaining({ functionName: 'commit', args: [hash] }),
      );
      expect(onSubmitted).toHaveBeenCalledExactlyOnceWith(HASH);
    });

    it("sends nothing when the browser won't save the secret", async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const setItem = vi
        .spyOn(Storage.prototype, 'setItem')
        .mockImplementation(() => {
          throw new DOMException('denied', 'SecurityError');
        });

      const thrown = await commitGuess(ACCOUNT, 2n).catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(UserFacingError);
      expect(getErrorMessage(thrown)).toBe(
        "Your browser didn't let this site save your guess, so nothing was sent. Allow site data for this page and try again.",
      );
      expect(writeContract).not.toHaveBeenCalled();
      setItem.mockRestore();
      error.mockRestore();
    });

    it('simulates on the pending block and sends its own explicit call', async () => {
      vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(receipt());
      // Whatever the simulation hands back, the send is built from the
      // commit's own arguments.
      vi.mocked(publicClient.simulateContract).mockResolvedValue({
        request: { functionName: 'somethingElse', blockTag: 'pending' },
      } as never);

      const hash = await commitGuess(ACCOUNT, 2n);

      expect(publicClient.simulateContract).toHaveBeenCalledWith(
        expect.objectContaining({
          functionName: 'commit',
          args: [hash],
          blockTag: 'pending',
          gas: COMMIT_GAS,
        }),
      );
      const [sent] = writeContract.mock.calls[0]!;
      // A fixed limit: a wallet estimating at the latest block can still be
      // inside the cooldown on an idle chain.
      expect(sent).toMatchObject({
        address: CONTRACT,
        functionName: 'commit',
        args: [hash],
        account: ACCOUNT,
        gas: COMMIT_GAS,
      });
      expect(sent).not.toHaveProperty('blockTag');
    });

    it('forgets the secret when the wallet prompt is rejected', async () => {
      writeContract.mockRejectedValue(userRejection());

      await expect(commitGuess(ACCOUNT, 2n)).rejects.toThrow();
      expect(localStorage.getItem(secretsStorageKey(scope))).toBeNull();
    });

    // An RPC or wallet error may come after the transaction was broadcast,
    // so only a rejected prompt proves nothing went out. A kept secret that
    // was never used is pruned by the next confirmed commit.
    it('keeps the secret when sending fails for any other reason', async () => {
      writeContract.mockRejectedValue(new Error('RPC down'));

      await expect(commitGuess(ACCOUNT, 2n)).rejects.toThrow('RPC down');
      expect(Object.keys(savedEntries())).toHaveLength(1);
    });

    it.each([
      ['reverts on chain', () => vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(receipt({ status: 'reverted' }))],
      ['is replaced in the wallet', () => replacedWith('replaced', receipt({ transactionHash: SPED_UP }))],
      ['may not have landed', () => vi.mocked(publicClient.waitForTransactionReceipt).mockRejectedValue(new WaitForTransactionReceiptTimeoutError({ hash: HASH }))],
    ])('keeps the secret once sent, even if the commit %s', async (_label, arrange) => {
      arrange();

      await expect(commitGuess(ACCOUNT, 2n)).rejects.toThrow();
      expect(Object.keys(savedEntries())).toHaveLength(1);
    });

    it('saves nothing when the commit would revert', async () => {
      const revert = new Error('CooldownActive');
      vi.mocked(publicClient.simulateContract).mockRejectedValue(revert);

      await expect(commitGuess(ACCOUNT, 2n)).rejects.toBe(revert);
      expect(localStorage.getItem(secretsStorageKey(scope))).toBeNull();
      expect(writeContract).not.toHaveBeenCalled();
    });

    it('forgets older secrets once the new commit is mined', async () => {
      const older = commitHashOf(1n, OLD_SALT, ACCOUNT);
      saveCommitSecret(scope, older, { guess: 1n, salt: OLD_SALT }, localStorage, 1);
      vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(receipt());

      const hash = await commitGuess(ACCOUNT, 3n);

      expect(secretOf(scope, older)).toBeUndefined();
      expect(secretOf(scope, hash)).toMatchObject({ guess: 3n });
    });

    it("keeps older secrets while the new commit isn't confirmed", async () => {
      const older = commitHashOf(1n, OLD_SALT, ACCOUNT);
      saveCommitSecret(scope, older, { guess: 1n, salt: OLD_SALT }, localStorage, 1);
      vi.mocked(publicClient.waitForTransactionReceipt).mockRejectedValue(
        new WaitForTransactionReceiptTimeoutError({ hash: HASH }),
      );

      await expect(commitGuess(ACCOUNT, 3n)).rejects.toBeInstanceOf(ReceiptUnavailableError);
      expect(secretOf(scope, older)).toEqual({ guess: 1n, salt: OLD_SALT });
    });
  });

  describe('revealGuess', () => {
    const secret = { guess: 2n, salt: SALT };
    const commitHash = commitHashOf(2n, SALT, ACCOUNT);

    beforeEach(() => {
      saveCommitSecret(scope, commitHash, secret);
    });

    it('simulates on the pending block and sends with a fixed gas limit', async () => {
      vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(
        receipt({ logs: [gamePlayedLog(CONTRACT, true, 2n)] }),
      );

      await revealGuess(ACCOUNT, secret);

      expect(publicClient.simulateContract).toHaveBeenCalledWith(
        expect.objectContaining({
          functionName: 'reveal',
          args: [2n, SALT],
          account: ACCOUNT,
          blockTag: 'pending',
          gas: REVEAL_GAS,
        }),
      );
      const [sent] = writeContract.mock.calls[0]!;
      expect(sent).toMatchObject({ functionName: 'reveal', args: [2n, SALT], gas: REVEAL_GAS });
      expect(sent).not.toHaveProperty('blockTag');
    });

    it('sends its own explicit call, whatever the simulation returns', async () => {
      vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(
        receipt({ logs: [gamePlayedLog(CONTRACT, true, 2n)] }),
      );
      vi.mocked(publicClient.simulateContract).mockResolvedValue({
        request: { functionName: 'somethingElse', blockTag: 'pending' },
      } as never);

      await revealGuess(ACCOUNT, secret);

      const [sent] = writeContract.mock.calls[0]!;
      expect(sent).toMatchObject({
        address: CONTRACT,
        functionName: 'reveal',
        args: [2n, SALT],
        account: ACCOUNT,
        gas: REVEAL_GAS,
      });
      expect(sent).not.toHaveProperty('blockTag');
    });

    it('returns the result and forgets the secret once mined', async () => {
      vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(
        receipt({ logs: [gamePlayedLog(CONTRACT, false, 3n)] }),
      );
      const onSubmitted = vi.fn();

      await expect(revealGuess(ACCOUNT, secret, onSubmitted)).resolves.toEqual({
        won: false,
        guessedNumber: 2n,
        correctNumber: 3n,
      });
      expect(onSubmitted).toHaveBeenCalledExactlyOnceWith(HASH);
      expect(secretOf(scope, commitHash)).toBeUndefined();
    });

    it("forgets the secret even when the mined reveal's result can't be read", async () => {
      vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(receipt());

      await expect(revealGuess(ACCOUNT, secret)).rejects.toBeInstanceOf(ResultUnreadableError);
      expect(secretOf(scope, commitHash)).toBeUndefined();
    });

    it('keeps the secret when the reveal reverts on chain', async () => {
      vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(
        receipt({ status: 'reverted' }),
      );

      await expect(revealGuess(ACCOUNT, secret)).rejects.toBeInstanceOf(TransactionRevertedError);
      expect(secretOf(scope, commitHash)).toEqual(secret);
    });

    it("keeps the secret when the reveal's receipt can't be fetched", async () => {
      vi.mocked(publicClient.waitForTransactionReceipt).mockRejectedValue(
        new WaitForTransactionReceiptTimeoutError({ hash: HASH }),
      );

      await expect(revealGuess(ACCOUNT, secret)).rejects.toBeInstanceOf(ReceiptUnavailableError);
      expect(secretOf(scope, commitHash)).toEqual(secret);
    });

    it('keeps the secret when the reveal would revert', async () => {
      const revert = new Error('RevealTooEarly');
      vi.mocked(publicClient.simulateContract).mockRejectedValue(revert);

      await expect(revealGuess(ACCOUNT, secret)).rejects.toBe(revert);
      expect(writeContract).not.toHaveBeenCalled();
      expect(secretOf(scope, commitHash)).toEqual(secret);
    });
  });

  it('reads the latest block number uncached', async () => {
    vi.mocked(publicClient.getBlockNumber).mockResolvedValue(42n);
    await expect(getLatestBlockNumber()).resolves.toBe(42n);
    expect(publicClient.getBlockNumber).toHaveBeenCalledWith({ cacheTime: 0 });
  });
});

describe('watchPlayerChanges', () => {
  type WatchArgs = {
    address: Address;
    abi: unknown;
    onLogs: (logs: unknown[]) => void;
    onError: (error: Error) => void;
  };
  function watch() {
    const unwatch = vi.fn();
    vi.mocked(publicClient.watchContractEvent).mockReturnValue(unwatch);
    const onPlayers = vi.fn();
    const onError = vi.fn();
    const stop = watchPlayerChanges(onPlayers, onError);
    const args = vi.mocked(publicClient.watchContractEvent).mock.calls[0][0] as unknown as WatchArgs;
    return { unwatch, onPlayers, onError, stop, args };
  }

  it('watches every event of this contract and returns the unwatch', () => {
    const { unwatch, stop, args } = watch();
    expect(args.address).toBe(CONTRACT);
    expect(args.abi).toBe(scoreSystemAbi);
    expect(args).not.toHaveProperty('eventName');
    expect(stop).toBe(unwatch);
  });

  it('reports each player named in a batch of logs once', () => {
    const { onPlayers, args } = watch();
    args.onLogs([
      { eventName: 'PointsTransferred', args: { from: OTHER, to: ACCOUNT, amount: 5n } },
      { eventName: 'PointsDistributed', args: { to: ACCOUNT, amount: 10n } },
      { eventName: 'StreakUpdated', args: { player: OTHER, currentStreak: 1n, bestStreak: 1n } },
    ]);
    expect(onPlayers).toHaveBeenCalledExactlyOnceWith([OTHER, ACCOUNT]);
  });

  it('skips logs it could not decode and stays quiet when no player is named', () => {
    const { onPlayers, args } = watch();
    args.onLogs([{ eventName: undefined, args: undefined }, { args: {} }]);
    expect(onPlayers).not.toHaveBeenCalled();
  });

  // watchPlayerChanges treats every address in an event as a player to
  // re-read. A new event with another kind of address (a token, a contract)
  // must be handled there before this list is updated.
  it('relies on every event address being a player (or an owner)', () => {
    const addressArgs = Object.fromEntries(
      scoreSystemAbi
        .filter((item) => item.type === 'event')
        .map((event) => [
          event.name,
          event.inputs.filter((input) => input.type === 'address').map((input) => input.name),
        ]),
    );
    expect(addressArgs).toEqual({
      CommitForfeited: ['player'],
      Committed: ['player'],
      GamePlayed: ['player'],
      MemberRegistered: ['member'],
      OwnershipTransferStarted: ['previousOwner', 'newOwner'],
      OwnershipTransferred: ['previousOwner', 'newOwner'],
      PointsDistributed: ['to'],
      PointsTransferred: ['from', 'to'],
      StreakUpdated: ['player'],
      TshirtWon: ['member'],
    });
  });

  it('passes watch errors on', () => {
    const { onError, args } = watch();
    const failure = new Error('filter not found');
    args.onError(failure);
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
  });
});
