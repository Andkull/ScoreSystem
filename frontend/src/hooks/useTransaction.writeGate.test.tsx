import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ReceiptUnavailableError } from '../blockchain/txErrors';
import { useTransaction } from './useTransaction';
import { WRONG_NETWORK_HINT_ID, WriteGateContext, type WriteGate } from './writeGate';

vi.mock('../blockchain/contractFunctions', () => ({
  findTransactionReceipt: vi.fn(),
}));

function gated(gate: WriteGate) {
  return ({ children }: { children: ReactNode }) => (
    <WriteGateContext value={gate}>{children}</WriteGateContext>
  );
}

describe('useTransaction with a write gate', () => {
  it('can run without a gate (the default lets writes through)', () => {
    const { result } = renderHook(() => useTransaction<string>());
    expect(result.current.canRun).toBe(true);
    expect(result.current.sendDescription).toBeUndefined();
  });

  it('cannot run while the gate is closed, and says why', () => {
    const { result } = renderHook(() => useTransaction<string>(), {
      wrapper: gated({ blocked: true, reasonId: 'why' }),
    });
    expect(result.current.canRun).toBe(false);
    expect(result.current.sendDescription).toBe('why');
  });

  it('sends nothing while the gate is closed', async () => {
    const { result } = renderHook(() => useTransaction<string>(), {
      wrapper: gated({ blocked: true, reasonId: 'why' }),
    });
    const action = vi.fn(async () => 'sent');

    let outcome: string | undefined = 'unset';
    await act(async () => {
      outcome = await result.current.run(action);
    });

    expect(action).not.toHaveBeenCalled();
    expect(outcome).toBeUndefined();
    expect(result.current.status).toEqual({ phase: 'idle' });
  });

  it('can run again once the gate opens', () => {
    let gate: WriteGate = { blocked: true, reasonId: 'why' };
    const { result, rerender } = renderHook(() => useTransaction<string>(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <WriteGateContext value={gate}>{children}</WriteGateContext>
      ),
    });
    expect(result.current.canRun).toBe(false);

    gate = { blocked: false };
    rerender();
    expect(result.current.canRun).toBe(true);
    expect(result.current.sendDescription).toBeUndefined();
  });

  it('names the paused hint last when the gate closes over an unconfirmed write', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let gate: WriteGate = { blocked: false };
    const { result, rerender } = renderHook(() => useTransaction<string>(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <WriteGateContext value={gate}>{children}</WriteGateContext>
      ),
    });
    // Sent, but its receipt couldn't be fetched: unconfirmed.
    const hash = `0x${'ab'.repeat(32)}` as const;
    await act(async () => {
      await result.current.run(async ({ onSubmitted }) => {
        onSubmitted(hash);
        throw new ReceiptUnavailableError(hash, new Error('timeout'));
      });
    });
    expect(result.current.status.phase).toBe('unconfirmed');

    gate = { blocked: true, reasonId: WRONG_NETWORK_HINT_ID };
    rerender();

    // styles/shared.css matches the paused button by the id suffix ($='-paused'), so
    // that id has to come last.
    expect(result.current.sendDescription).toBe(
      `${WRONG_NETWORK_HINT_ID} ${result.current.pausedHintId}`,
    );
    expect(result.current.sendDescription).toMatch(/-paused$/);
  });
});
