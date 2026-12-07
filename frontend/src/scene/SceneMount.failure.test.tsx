import { createRef } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { REDUCED_MOTION_QUERY } from '../motion/useReducedMotion';
import { installMatchMedia } from '../test/matchMedia';
import { SceneMount } from './SceneMount';

// Its own file: React keeps the outcome of a lazy import for the life of the
// module, so a failed load can't share a file with successful ones.

const fake = vi.hoisted(() => ({ loads: 0 }));

vi.mock('../motion/webgl', () => ({ hasWebGL: () => true }));

vi.mock('./loadScene', () => ({
  loadScene: () => {
    fake.loads += 1;
    return Promise.reject(new Error('Failed to fetch dynamically imported module'));
  },
}));

function mount(onLive = vi.fn()) {
  const view = render(<SceneMount face={createRef<HTMLElement>()} onLive={onLive} />);
  return { ...view, onLive, slot: view.container.firstElementChild as HTMLElement };
}

describe('SceneMount when the 3D chunk fails to load', () => {
  it('leaves the slot empty, never goes live, and says why in the console once', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const first = mount();

    await waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith(
        expect.stringContaining('3D scene unavailable'),
        // The error itself, stack included, then React's component stack.
        expect.objectContaining({ message: 'Failed to fetch dynamically imported module' }),
        expect.any(String),
      ),
    );
    expect(first.slot).toBeEmptyDOMElement();
    expect(first.onLive).not.toHaveBeenCalledWith(true);

    // A board mounted afterwards doesn't try again, or log again.
    const reports = consoleError.mock.calls.filter(([message]) =>
      String(message).includes('3D scene unavailable'),
    ).length;
    first.unmount();
    const second = mount();
    await act(async () => {});

    expect(second.slot).toBeEmptyDOMElement();
    expect(fake.loads).toBe(1);
    expect(
      consoleError.mock.calls.filter(([message]) => String(message).includes('3D scene unavailable')),
    ).toHaveLength(reports);
  });

  it('does not try again in the same mount when the motion setting goes on and off', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const media = installMatchMedia({ [REDUCED_MOTION_QUERY]: false });
    const reports = () =>
      consoleError.mock.calls.filter(([message]) => String(message).includes('3D scene unavailable')).length;

    const { slot } = mount();
    await waitFor(() => expect(reports()).toBe(1));

    // Still and back: a new error boundary would be given the scene again.
    act(() => media.set(REDUCED_MOTION_QUERY, true));
    act(() => media.set(REDUCED_MOTION_QUERY, false));
    await act(async () => {});

    expect(slot).toBeEmptyDOMElement();
    expect(reports()).toBe(1);
  });
});
