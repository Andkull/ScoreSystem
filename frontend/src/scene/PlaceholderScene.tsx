import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef, useState } from 'react';
import type { Group } from 'three';
import type { SceneProps } from './sceneProps';

// A stand-in that proves the lazy 3D chunk, the quality tiers and the
// fallbacks work end to end. The real board replaces it in #39; nothing here
// is meant to last.

const TILE_COUNT = { lite: 5, full: 9 } as const;
const TILE_GAP = 1.15;

function Tiles({ count }: { count: number }) {
  const group = useRef<Group>(null);

  useFrame(({ clock }) => {
    if (!group.current) return;
    const time = clock.getElapsedTime();
    group.current.children.forEach((tile, index) => {
      // A slow wave of tiles rocking on their top hinge.
      tile.rotation.x = Math.sin(time * 1.2 - index * 0.5) * 0.35;
    });
  });

  return (
    <group ref={group} position={[(-(count - 1) * TILE_GAP) / 2, 0, 0]}>
      {Array.from({ length: count }, (_, index) => (
        <mesh key={index} position={[index * TILE_GAP, 0, 0]}>
          <boxGeometry args={[1, 1.4, 0.08]} />
          <meshStandardMaterial color="#20242c" roughness={0.6} />
        </mesh>
      ))}
    </group>
  );
}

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

// True while any part of the element is in the viewport. Starts true: the
// slot sits at the top of the page.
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

export default function PlaceholderScene({ tier, onContextLost }: SceneProps) {
  const { ref, onScreen } = useOnScreen();

  return (
    <div ref={ref} className="sceneCanvas">
      <Canvas
        // Nothing is drawn while the slot is scrolled out of view.
        frameloop={onScreen ? 'always' : 'never'}
        // Phones render at a lower pixel ratio and without antialiasing.
        dpr={tier === 'lite' ? [1, 1.5] : [1, 2]}
        // 'default' power: a decoration shouldn't wake a laptop's discrete GPU.
        gl={{ antialias: tier === 'full', powerPreference: 'default' }}
        camera={{ position: [0, 0, 7], fov: 35 }}
      >
        <ContextLossWatcher onContextLost={onContextLost} />
        <ambientLight intensity={0.9} />
        <directionalLight position={[3, 4, 5]} intensity={2.2} />
        <Tiles count={TILE_COUNT[tier]} />
      </Canvas>
    </div>
  );
}
