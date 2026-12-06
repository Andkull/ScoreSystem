import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { REDUCED_MOTION_QUERY } from '../motion/useReducedMotion';
import { installMatchMedia } from '../test/matchMedia';
import { SceneMount } from './SceneMount';

// Plain functions, not vi.fn: the Vitest config resets mock implementations
// before every test.
const fake = vi.hoisted(() => ({ webgl: true, loads: 0 }));

vi.mock('../motion/webgl', () => ({ hasWebGL: () => fake.webgl }));

// Stands in for the 3D chunk: a button that reports the tier it was given
// and loses its context when clicked. Found by its text, not its role: the
// slot is aria-hidden.
vi.mock('./loadScene', () => ({
  loadScene: () => {
    fake.loads += 1;
    return Promise.resolve({
      default: ({ tier, onContextLost }: { tier: string; onContextLost: () => void }) => (
        <button type="button" onClick={onContextLost}>
          scene {tier}
        </button>
      ),
    });
  },
}));

const COARSE_POINTER_QUERY = '(pointer: coarse)';

beforeEach(() => {
  fake.webgl = true;
  fake.loads = 0;
  // jsdom reports the real core count, and few cores means the lite scene:
  // pinned so the tier doesn't depend on the machine running the tests.
  Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, value: 8 });
});

describe('SceneMount', () => {
  // These two run first: once the chunk has been asked for, React keeps it,
  // so the load count only means something here. Both also check that the
  // scene isn't on screen, which holds in any order.
  it('never downloads the scene when reduced motion is on', async () => {
    installMatchMedia({ [REDUCED_MOTION_QUERY]: true });
    render(<SceneMount />);

    expect(screen.getByTestId('scene-still')).toBeInTheDocument();
    // Give a wrongly started import the chance to show up.
    await act(async () => {});
    expect(fake.loads).toBe(0);
    expect(screen.queryByText(/^scene/)).not.toBeInTheDocument();
  });

  it('never downloads the scene without WebGL', async () => {
    fake.webgl = false;
    render(<SceneMount />);

    expect(screen.getByTestId('scene-still')).toBeInTheDocument();
    await act(async () => {});
    expect(fake.loads).toBe(0);
    expect(screen.queryByText(/^scene/)).not.toBeInTheDocument();
  });

  it('shows the still while the scene loads, then the full scene', async () => {
    render(<SceneMount />);
    expect(screen.getByTestId('scene-still')).toBeInTheDocument();

    expect(await screen.findByText('scene full')).toBeInTheDocument();
    expect(screen.queryByTestId('scene-still')).not.toBeInTheDocument();
  });

  it('gives a touch device the lite scene', async () => {
    installMatchMedia({ [COARSE_POINTER_QUERY]: true });
    render(<SceneMount />);

    expect(await screen.findByText('scene lite')).toBeInTheDocument();
  });

  it('swaps to the still when reduced motion is turned on while mounted', async () => {
    const media = installMatchMedia({ [REDUCED_MOTION_QUERY]: false });
    render(<SceneMount />);
    expect(await screen.findByText('scene full')).toBeInTheDocument();

    act(() => media.set(REDUCED_MOTION_QUERY, true));

    // Unmounted, not hidden: its render loop goes with it.
    expect(screen.queryByText(/^scene/)).not.toBeInTheDocument();
    expect(screen.getByTestId('scene-still')).toBeInTheDocument();
  });

  it('swaps to the still when the scene loses its WebGL context, and says so in the console', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const user = userEvent.setup();
    render(<SceneMount />);

    await user.click(await screen.findByText('scene full'));

    expect(screen.queryByText(/^scene/)).not.toBeInTheDocument();
    expect(screen.getByTestId('scene-still')).toBeInTheDocument();
    expect(consoleWarn).toHaveBeenCalledWith(expect.stringContaining('lost its WebGL context'));
  });

  it('keeps the whole slot out of the accessibility tree', async () => {
    const { container } = render(<SceneMount />);
    await screen.findByText('scene full');

    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
  });
});
