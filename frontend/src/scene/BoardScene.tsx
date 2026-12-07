import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PerspectiveCamera } from 'three';
import { parseCssColor } from './cssColor';
import { drawGlyphAtlas } from './glyphAtlas';
import type { SceneProps } from './sceneProps';
import { createWall, type Pointer } from './wall';

// The 3D board (#39): the lazy chunk's entry. All the drawing is in wall.ts;
// this is the canvas, the camera, the listeners and the hand-over with the
// DOM board.

// The lens, across the face's longer side: very long, so a leaf coming
// forward at the far end of a wide board stays over its own tile instead of
// being thrown sideways across its neighbours.
const FIELD_OF_VIEW = 12;
// A glyph cell's side in the atlas, in canvas pixels.
const ATLAS_CELL = { lite: 128, full: 256 } as const;

// Reports a WebGL context the browser took away. Inside the Canvas so the
// listener is removed in an effect cleanup, which runs before the renderer
// is disposed: react-three-fiber drops the context itself on unmount, and
// that must not be mistaken for a loss.
function ContextLossWatcher({ onContextLost }: Pick<SceneProps, 'onContextLost'>) {
  const canvas = useThree((state) => state.gl.domElement);

  useEffect(() => {
    canvas.addEventListener('webglcontextlost', onContextLost);
    return () => canvas.removeEventListener('webglcontextlost', onContextLost);
  }, [canvas, onContextLost]);

  return null;
}

// Puts the camera where one unit of the scene is one CSS pixel on the
// board's face, so the scene can use the DOM's own rectangles.
function PixelCamera() {
  const camera = useThree((state) => state.camera) as PerspectiveCamera;
  const width = useThree((state) => state.size.width);
  const height = useThree((state) => state.size.height);

  useLayoutEffect(() => {
    if (height === 0) return;
    const distance = Math.max(width, height) / 2 / Math.tan((FIELD_OF_VIEW * Math.PI) / 360);
    // three's angle is the vertical one: whatever shows the face's height
    // from that far.
    // eslint-disable-next-line react-hooks/immutability -- three's camera is a mutable object by design; react-three-fiber hands out the same instance
    camera.fov = (Math.atan(height / 2 / distance) * 360) / Math.PI;
    camera.near = distance / 10;
    camera.far = distance * 4;
    camera.position.set(0, 0, distance);
    camera.updateProjectionMatrix();
  }, [camera, width, height]);

  return null;
}

// Where the pointer is and how fast it moves, for the lean and the ruffle.
// On the window: the canvas takes no pointer events. Mouse and pen only: a
// finger's tap is not a hover.
function usePointer(enabled: boolean) {
  const pointer = useRef<Pointer>({ x: undefined, y: 0, speed: 0 });

  useEffect(() => {
    if (!enabled) return;
    let last = 0;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      const state = pointer.current;
      const elapsed = event.timeStamp - last;
      if (state.x !== undefined && elapsed > 0 && elapsed < 100) {
        state.speed = Math.hypot(event.clientX - state.x, event.clientY - state.y) / elapsed;
      }
      state.x = event.clientX;
      state.y = event.clientY;
      last = event.timeStamp;
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, [enabled]);

  return pointer;
}

function Board({ tier, face, onLive }: Pick<SceneProps, 'tier' | 'face' | 'onLive'>) {
  const [wall] = useState(() => createWall(tier));
  // A failure while preparing can't be thrown from a promise: it is kept and
  // thrown from the next render, where the error boundary catches it.
  // Wrapped: whatever was thrown, even nothing at all, is a failure.
  const [failure, setFailure] = useState<{ error: unknown }>();
  const pointer = usePointer(tier === 'full');
  const live = useRef(false);
  const broken = useRef(false);
  const renderer = useThree((state) => state.gl);

  // The scene has failed outside React's render (the frame loop, a shader
  // report, a promise), where no error boundary sees it. The DOM tiles come
  // back first, nothing of the scene's is left over them, and the failure
  // goes to the boundary through the next render.
  const [fail] = useState(() => (error: unknown) => {
    broken.current = true;
    wall.hide();
    if (live.current) {
      live.current = false;
      onLive(false);
    }
    setFailure({ error });
  });

  // A shader that doesn't compile draws nothing and throws nothing: three
  // only reports it. Treated as a failure, so the DOM board stays.
  useEffect(() => {
    const debug = renderer.debug;
    const before = debug.onShaderError;
    // eslint-disable-next-line react-hooks/immutability -- three reports shader errors through this settable hook on its renderer; there is no listener API
    debug.onShaderError = () => fail(new Error('The shader of the 3D board did not compile'));
    return () => {
      debug.onShaderError = before;
    };
  }, [renderer, fail]);

  useEffect(() => () => wall.dispose(), [wall]);

  // The glyphs, in the face the DOM tiles are set in.
  useEffect(() => {
    const element = face.current;
    const tile = element?.querySelector('[data-tile]');
    if (!element || !tile) {
      // The board always renders its flaps, so this is a mistake in the
      // markup. Nothing would ever be drawn: said, not left as an empty
      // canvas nobody can explain.
      console.warn('3D scene found no tiles on the board to draw, the DOM board stays.');
      return;
    }
    const style = getComputedStyle(tile);
    const tokens = getComputedStyle(element);
    const brand = parseCssColor(tokens.getPropertyValue('--color-brand'));
    let cancelled = false;
    drawGlyphAtlas({ family: style.fontFamily, weight: style.fontWeight }, ATLAS_CELL[tier]).then(
      (atlas) => {
        if (cancelled) return;
        if (!brand) throw new Error('The brand colour token could not be read');
        wall.setAtlas(atlas, brand);
      },
    ).catch((error: unknown) => {
      if (!cancelled) fail(error);
    });
    return () => {
      cancelled = true;
    };
  }, [wall, face, tier, fail]);

  // The DOM tiles come back the moment this stops drawing.
  useEffect(
    () => () => {
      if (live.current) onLive(false);
      live.current = false;
    },
    [onLive],
  );

  useFrame((_state, delta) => {
    const element = face.current;
    if (!element || broken.current) return;
    let drawn: boolean;
    try {
      drawn = wall.frame(element, performance.now(), Math.min(50, delta * 1000), pointer.current);
    } catch (error) {
      fail(error);
      return;
    }
    if (drawn !== live.current) {
      live.current = drawn;
      onLive(drawn);
    }
  });

  if (failure) throw failure.error;
  return <primitive object={wall.object} />;
}

// True while any part of the element is in the viewport. Starts true: the
// board sits at the top of the page.
function useOnScreen() {
  const ref = useRef<HTMLDivElement>(null);
  const [onScreen, setOnScreen] = useState(true);

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setOnScreen(entry.isIntersecting);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return { ref, onScreen };
}

export default function BoardScene({ tier, face, onLive, onContextLost }: SceneProps) {
  const { ref, onScreen } = useOnScreen();

  return (
    <div ref={ref} className='sceneCanvas'>
      <Canvas
        // Nothing is drawn while the board is scrolled out of view.
        frameloop={onScreen ? 'always' : 'never'}
        // Phones render at a lower pixel ratio and without antialiasing.
        dpr={tier === 'lite' ? [1, 1.5] : [1, 2]}
        // 'default' power: a decoration shouldn't wake a laptop's discrete GPU.
        gl={{ antialias: tier === 'full', alpha: true, powerPreference: 'default' }}
        camera={{ fov: FIELD_OF_VIEW }}
        // The board's controls are under this, in the DOM: it takes no
        // pointer (react-three-fiber would otherwise switch them on).
        style={{ pointerEvents: 'none' }}
      >
        <ContextLossWatcher onContextLost={onContextLost} />
        <PixelCamera />
        <Board tier={tier} face={face} onLive={onLive} />
      </Canvas>
    </div>
  );
}
