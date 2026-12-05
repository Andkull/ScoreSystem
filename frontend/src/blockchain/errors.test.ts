import {
  BaseError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  encodeErrorResult,
  UserRejectedRequestError,
} from 'viem';
import { describe, expect, it } from 'vitest';
import { scoreSystemAbi } from './abi';
import { getErrorMessage } from './errors';

// A revert as viem reports it from simulateContract: the decoded revert,
// wrapped in the execution error for the function that was called.
function revertWith(reason: string) {
  const data = encodeErrorResult({
    abi: [
      {
        type: 'error',
        name: 'Error',
        inputs: [{ name: 'message', type: 'string' }],
      },
    ],
    errorName: 'Error',
    args: [reason],
  });
  const revert = new ContractFunctionRevertedError({
    abi: scoreSystemAbi,
    data,
    functionName: 'transferPoints',
  });
  return new ContractFunctionExecutionError(revert, {
    abi: scoreSystemAbi,
    functionName: 'transferPoints',
    args: ['0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC', 20n],
  });
}

describe('getErrorMessage', () => {
  it("shows the contract's revert reason", () => {
    expect(getErrorMessage(revertWith('Not enough points'))).toBe(
      'Not enough points',
    );
  });

  it('explains a rejected wallet prompt in plain words', () => {
    const error = new UserRejectedRequestError(new Error('User denied'));
    expect(getErrorMessage(error)).toBe('Transaction rejected in wallet');
  });

  it('finds a wallet rejection wrapped in a contract call error', () => {
    const error = new ContractFunctionExecutionError(
      new UserRejectedRequestError(new Error('User denied')),
      { abi: scoreSystemAbi, functionName: 'buyTshirt', args: [] },
    );
    expect(getErrorMessage(error)).toBe('Transaction rejected in wallet');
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

  it('uses the message of a plain Error', () => {
    expect(getErrorMessage(new Error('Connect your wallet first'))).toBe(
      'Connect your wallet first',
    );
  });

  it('has a generic message for anything else', () => {
    expect(getErrorMessage('boom')).toBe('Something went wrong');
    expect(getErrorMessage(undefined)).toBe('Something went wrong');
  });
});
