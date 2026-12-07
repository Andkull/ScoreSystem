import { StrictMode } from 'react';
import { act, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAYOFF_MS, usePayoff, type Outcome } from './usePayoff';

type Props = { outcome: Outcome | undefined };

function renderPayoff(outcome?: Outcome, strict = false) {
  return renderHook(({ outcome }: Props) => usePayoff(outcome), {
    initialProps: { outcome },
    wrapper: strict ? StrictMode : undefined,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('usePayoff', () => {
  it('plays when a result arrives while mounted', () => {
    const { result, rerender } = renderPayoff();
    expect(result.current).toBeUndefined();

    rerender({ outcome: 'won' });
    expect(result.current).toBe('won');
  });

  it('plays the loss as its own payoff', () => {
    const { result, rerender } = renderPayoff();
    rerender({ outcome: 'lost' });
    expect(result.current).toBe('lost');
  });

  it('does not replay a result that was already there on mount', () => {
    // A remount (the card, the account-keyed page) finds the stored result.
    const { result, rerender } = renderPayoff('won');
    expect(result.current).toBeUndefined();

    rerender({ outcome: 'won' });
    expect(result.current).toBeUndefined();
  });

  it("does not replay on StrictMode's second mount pass", () => {
    const { result } = renderPayoff('lost', true);
    expect(result.current).toBeUndefined();
  });

  it('plays once under StrictMode when the result arrives', () => {
    const { result, rerender } = renderPayoff(undefined, true);
    rerender({ outcome: 'won' });
    expect(result.current).toBe('won');

    act(() => vi.advanceTimersByTime(PAYOFF_MS));
    expect(result.current).toBeUndefined();
  });

  it('is over in under a second', () => {
    expect(PAYOFF_MS).toBeLessThan(1000);
    const { result, rerender } = renderPayoff();
    rerender({ outcome: 'won' });

    act(() => vi.advanceTimersByTime(PAYOFF_MS - 1));
    expect(result.current).toBe('won');
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toBeUndefined();
  });

  it('is cut short by a key press', () => {
    const { result, rerender } = renderPayoff();
    rerender({ outcome: 'won' });

    fireEvent.keyDown(window, { key: 'Tab' });
    expect(result.current).toBeUndefined();
  });

  it('is cut short by a press of the pointer', () => {
    const { result, rerender } = renderPayoff();
    rerender({ outcome: 'lost' });

    fireEvent.pointerDown(window);
    expect(result.current).toBeUndefined();
  });

  it('ends when the result goes away, and plays again for the next one', () => {
    const { result, rerender } = renderPayoff();
    rerender({ outcome: 'won' });
    // A new play clears the last result.
    rerender({ outcome: undefined });
    expect(result.current).toBeUndefined();

    rerender({ outcome: 'lost' });
    expect(result.current).toBe('lost');
  });

  it('stops listening once it is over', () => {
    const remove = vi.spyOn(window, 'removeEventListener');
    const { rerender } = renderPayoff();
    rerender({ outcome: 'won' });
    act(() => vi.advanceTimersByTime(PAYOFF_MS));

    expect(remove).toHaveBeenCalledWith('keydown', expect.any(Function));
    expect(remove).toHaveBeenCalledWith('pointerdown', expect.any(Function));
  });
});
