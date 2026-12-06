import { Canvas, useFrame } from '@react-three/fiber';
import { useRef } from 'react';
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

export default function PlaceholderScene({ tier, onContextLost }: SceneProps) {
  return (
    <Canvas
      // Phones render at a lower pixel ratio and without antialiasing.
      dpr={tier === 'lite' ? [1, 1.5] : [1, 2]}
      gl={{ antialias: tier === 'full', powerPreference: 'high-performance' }}
      camera={{ position: [0, 0, 7], fov: 35 }}
      onCreated={({ gl }) => {
        gl.domElement.addEventListener('webglcontextlost', onContextLost, { once: true });
      }}
    >
      <ambientLight intensity={0.9} />
      <directionalLight position={[3, 4, 5]} intensity={2.2} />
      <Tiles count={TILE_COUNT[tier]} />
    </Canvas>
  );
}
