import { useEffect, useRef, useState } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { REDUCED_MOTION_QUERY } from '../motion/useReducedMotion';
import { installMatchMedia } from '../test/matchMedia';
import { SceneMount } from './SceneMount';

// Plain functions, not vi.fn: the Vitest config resets mock implementations
// before every test.
const fake = vi.hoisted(() => ({ webgl: true, loads: 0, renders: 0 }));

vi.mock('../motion/webgl', () => ({ hasWebGL: () => fake.webgl }));

type SceneStandInProps = {
  tier: string;
  onLive: (live: boolean) => void;
  onContextLost: () => void;
};

// Stands in for the 3D chunk: a button that reports the tier it was given,
// says it is drawing (as the real scene does after its first frames) and
// loses its context when clicked. Found by its text, not its role: the slot
// is aria-hidden.
vi.mock('./loadScene', () => ({
  loadScene: () => {
    fake.loads += 1;
    return Promise.resolve({
      default: function SceneStandIn({ tier, onLive, onContextLost }: SceneStandInProps) {
        fake.renders += 1;
        useEffect(() => {
          onLive(true);
          return () => onLive(false);
        }, [onLive]);
        return (
          <button type="button" onClick={onContextLost}>
            scene {tier}
          </button>
        );
      },
    });
  },
}));

const COARSE_POINTER_QUERY = '(pointer: coarse)';
const FORCED_COLORS_QUERY = '(forced-colors: active)';

// The mount as the board uses it: over a face, reporting whether the scene
// is drawing. `tick` re-renders the parent, as the game does every second.
function Harness() {
  const face = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);
  const [ticks, setTicks] = useState(0);
  return (
    <div ref={face} data-live={live} data-testid="face">
      <SceneMount face={face} onLive={setLive} />
      <button type="button" onClick={() => setTicks(ticks + 1)}>
        tick {ticks}
      </button>
    </div>
  );
}

const live = () => screen.getByTestId('face').dataset.live === 'true';
const slot = () => screen.getByTestId('face').firstElementChild as HTMLElement;

beforeEach(() => {
  fake.webgl = true;
  fake.loads = 0;
  fake.renders = 0;
  // jsdom reports the real core count, and few cores means the lite scene:
  // pinned so the tier doesn't depend on the machine running the tests.
  Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, value: 8 });
});

describe('SceneMount', () => {
  // These three run first: once the chunk has been asked for, React keeps
  // it, so the load count only means something here. Each also checks that
  // the scene isn't on screen, which holds in any order.
  it('never downloads the scene when reduced motion is on', async () => {
    installMatchMedia({ [REDUCED_MOTION_QUERY]: true });
    render(<Harness />);

    // Give a wrongly started import the chance to show up.
    await act(async () => {});
    expect(fake.loads).toBe(0);
    expect(slot()).toBeEmptyDOMElement();
    expect(live()).toBe(false);
  });

  it('never downloads the scene without WebGL', async () => {
    fake.webgl = false;
    render(<Harness />);

    await act(async () => {});
    expect(fake.loads).toBe(0);
    expect(slot()).toBeEmptyDOMElement();
    expect(live()).toBe(false);
  });

  it('never downloads the scene when colours are forced', async () => {
    installMatchMedia({ [FORCED_COLORS_QUERY]: true });
    render(<Harness />);

    await act(async () => {});
    expect(fake.loads).toBe(0);
    expect(slot()).toBeEmptyDOMElement();
  });

  it('shows nothing of its own while the scene loads, then the full scene, live', async () => {
    render(<Harness />);
    // The DOM board under the slot is the loader.
    expect(slot()).toBeEmptyDOMElement();
    expect(live()).toBe(false);

    expect(await screen.findByText('scene full')).toBeInTheDocument();
    await waitFor(() => expect(live()).toBe(true));
  });

  it('gives a touch device the lite scene', async () => {
    installMatchMedia({ [COARSE_POINTER_QUERY]: true });
    render(<Harness />);

    expect(await screen.findByText('scene lite')).toBeInTheDocument();
  });

  it("is not re-rendered by its parent's re-renders", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await screen.findByText('scene full');
    const before = fake.renders;

    await user.click(screen.getByText('tick 0'));
    await user.click(screen.getByText('tick 1'));

    expect(fake.renders).toBe(before);
  });

  it('takes the scene away when reduced motion is turned on while mounted', async () => {
    const media = installMatchMedia({ [REDUCED_MOTION_QUERY]: false });
    render(<Harness />);
    expect(await screen.findByText('scene full')).toBeInTheDocument();
    expect(live()).toBe(true);

    act(() => media.set(REDUCED_MOTION_QUERY, true));

    // Unmounted, not hidden: its render loop goes with it.
    expect(slot()).toBeEmptyDOMElement();
    expect(live()).toBe(false);
  });

  it('keeps the whole slot out of the accessibility tree', async () => {
    render(<Harness />);
    await screen.findByText('scene full');

    expect(slot()).toHaveAttribute('aria-hidden', 'true');
  });

  describe('when the scene loses its WebGL context', () => {
    it('takes the scene away, and says so in the console', async () => {
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const user = userEvent.setup();
      render(<Harness />);

      await user.click(await screen.findByText('scene full'));

      expect(slot()).toBeEmptyDOMElement();
      expect(live()).toBe(false);
      expect(consoleWarn).toHaveBeenCalledWith(expect.stringContaining('lost its WebGL context'));
    });

    it('stays off for a board mounted afterwards', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const user = userEvent.setup();
      const first = render(<Harness />);
      await user.click(await screen.findByText('scene full'));
      first.unmount();

      // As when the account or the step changes: a new board, a new mount.
      render(<Harness />);
      await act(async () => {});
      expect(slot()).toBeEmptyDOMElement();
      expect(live()).toBe(false);
    });
  });
});
