import {
  encodeAbiParameters,
  encodeEventTopics,
  TransactionReceiptNotFoundError,
  WaitForTransactionReceiptTimeoutError,
  type Address,
  type Hash,
  type Log,
  type ReplacementReturnType,
  type TransactionReceipt,
} from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  findTransactionReceipt,
  playGame,
  readGameResult,
  registerPlayer,
} from './contractFunctions';
import { scoreSystemAbi } from './abi';
import { getErrorMessage, UserFacingError } from './errors';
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

  it("still waits by hash when the sent transaction can't be looked up", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mined = receipt();
    vi.mocked(publicClient.getTransaction).mockRejectedValue(new Error('not found'));
    vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(mined);
    const onSubmitted = vi.fn();

    await expect(registerPlayer(ACCOUNT, onSubmitted)).resolves.toBe(mined);
    expect(onSubmitted).toHaveBeenCalledExactlyOnceWith(HASH);
    const [args] = vi.mocked(publicClient.waitForTransactionReceipt).mock.calls[0]!;
    expect(args).not.toHaveProperty('replacement');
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

  it("says the game was played when its result can't be read", async () => {
    vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(receipt());

    const error = await playGame(ACCOUNT, 1n).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ResultUnreadableError);
    expect(error).toMatchObject({
      hash: HASH,
      message: "You played, but the result couldn't be read. Check your score.",
    });
  });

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
