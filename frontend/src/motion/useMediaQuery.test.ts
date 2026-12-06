import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { installMatchMedia } from '../test/matchMedia';
import { useMediaQuery } from './useMediaQuery';
import { REDUCED_MOTION_QUERY, useReducedMotion } from './useReducedMotion';

const QUERY = '(max-width: 767px)';

describe('useMediaQuery', () => {
  it('is false where matchMedia does not exist', () => {
    expect(window.matchMedia).toBeUndefined();
    const { result } = renderHook(() => useMediaQuery(QUERY));
    expect(result.current).toBe(false);
  });

  it('reads the current answer on first render', () => {
    installMatchMedia({ [QUERY]: true });
    const { result } = renderHook(() => useMediaQuery(QUERY));
    expect(result.current).toBe(true);
  });

  it('follows a change while mounted', () => {
    const media = installMatchMedia({ [QUERY]: false });
    const { result } = renderHook(() => useMediaQuery(QUERY));
    expect(result.current).toBe(false);

    act(() => media.set(QUERY, true));
    expect(result.current).toBe(true);

    act(() => media.set(QUERY, false));
    expect(result.current).toBe(false);
  });

  it('stops listening on unmount', () => {
    const media = installMatchMedia({ [QUERY]: false });
    const { unmount } = renderHook(() => useMediaQuery(QUERY));
    expect(media.listenerCount(QUERY)).toBe(1);

    unmount();
    expect(media.listenerCount(QUERY)).toBe(0);
  });
});

describe('useReducedMotion', () => {
  it('is false where matchMedia does not exist', () => {
    const { result } = renderHook(() => useReducedMotion());
    expect(result.current).toBe(false);
  });

  it('follows the reduced-motion setting, including a change while mounted', () => {
    const media = installMatchMedia({ [REDUCED_MOTION_QUERY]: false });
    const { result } = renderHook(() => useReducedMotion());
    expect(result.current).toBe(false);

    act(() => media.set(REDUCED_MOTION_QUERY, true));
    expect(result.current).toBe(true);
  });
});
