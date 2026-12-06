import {
  TransactionReceiptNotFoundError,
  WaitForTransactionReceiptTimeoutError,
  type Hash,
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
import { getErrorMessage } from './errors';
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
  },
  getWalletClient: vi.fn(),
}));

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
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
  });

  it('reports the hash once sent, then returns the receipt', async () => {
    const mined = receipt();
    vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(mined);
    const onSubmitted = vi.fn();

    await expect(registerPlayer(onSubmitted)).resolves.toBe(mined);
    expect(onSubmitted).toHaveBeenCalledExactlyOnceWith(HASH);
  });

  it('keeps the hash and receipt when the transaction reverts on chain', async () => {
    const reverted = receipt({ status: 'reverted' });
    vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(reverted);

    const error = await registerPlayer().catch((e: unknown) => e);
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

    const error = await registerPlayer().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReceiptUnavailableError);
    expect(error).not.toBeInstanceOf(TransactionRevertedError);
    expect(error).toMatchObject({ hash: HASH, cause: timeout });
    expect((error as Error).message).toMatch(/couldn't confirm the transaction yet/);
    expect(getErrorMessage(error)).toBe((error as Error).message);
  });

  it("says the game was played when its result can't be read", async () => {
    vi.mocked(publicClient.waitForTransactionReceipt).mockResolvedValue(receipt());

    const error = await playGame(1n).catch((e: unknown) => e);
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
    'fails, with the original hash, when the wallet %s the transaction',
    async (reason) => {
      replacedWith(reason, receipt({ transactionHash: SPED_UP }));

      const error = await registerPlayer().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TransactionReplacedError);
      expect(error).toMatchObject({ hash: HASH });
      expect(getErrorMessage(error)).toBe(
        "This transaction was cancelled or replaced in your wallet, so it didn't go through.",
      );
    },
  );

  it('follows a sped-up transaction as the same one, under its new hash', async () => {
    const mined = receipt({ transactionHash: SPED_UP });
    replacedWith('repriced', mined);
    const onSubmitted = vi.fn();

    await expect(registerPlayer(onSubmitted)).resolves.toBe(mined);
    expect(onSubmitted).toHaveBeenNthCalledWith(1, HASH);
    expect(onSubmitted).toHaveBeenNthCalledWith(2, SPED_UP);
  });

  it('reports a sped-up revert under the new hash', async () => {
    replacedWith('repriced', receipt({ status: 'reverted', transactionHash: SPED_UP }));

    const error = await registerPlayer().catch((e: unknown) => e);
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
});
