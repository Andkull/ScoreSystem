import {
  WaitForTransactionReceiptTimeoutError,
  type Hash,
  type TransactionReceipt,
} from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { playGame, registerPlayer } from './contractFunctions';
import { getErrorMessage } from './errors';
import {
  ReceiptUnavailableError,
  ResultUnreadableError,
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
  },
  getWalletClient: vi.fn(),
}));

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const HASH: Hash = `0x${'ab'.repeat(32)}`;

function receipt(overrides: Partial<TransactionReceipt> = {}) {
  return { status: 'success', logs: [], ...overrides } as TransactionReceipt;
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
      message: 'Transaction reverted',
    });
    // App copy, so it isn't replaced by the generic fallback.
    expect(getErrorMessage(error)).toBe('Transaction reverted');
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
});
