import { lazy, Suspense, useCallback, useState } from 'react';
import type { SceneTier } from '../motion/qualityTier';
import { useQualityTier } from '../motion/useQualityTier';
import { loadScene } from './loadScene';
import { SceneErrorBoundary } from './SceneErrorBoundary';
import { SceneStill } from './SceneStill';

const Scene = lazy(loadScene);

// The slot the 3D lives in. It always has the same size, so the page doesn't
// move when the scene arrives, and it is decoration only: hidden from
// assistive technology, never in the tab order.
export function SceneMount() {
  const tier = useQualityTier();
  const [contextLost, setContextLost] = useState(false);

  // Stable, so the scene's listener isn't re-attached on every render.
  const handleContextLost = useCallback(() => {
    // The page shows nothing wrong, so say it for whoever is debugging.
    console.warn('3D scene lost its WebGL context, showing the still instead.');
    setContextLost(true);
  }, []);

  // The tier to draw, or null for the still. With null, <Scene> is never
  // rendered, so its chunk is never requested.
  const sceneTier: SceneTier | null = tier === 'still' || contextLost ? null : tier;

  return (
    <div className="sceneSlot" aria-hidden="true">
      {sceneTier ? (
        <SceneErrorBoundary fallback={<SceneStill />}>
          <Suspense fallback={<SceneStill />}>
            <Scene tier={sceneTier} onContextLost={handleContextLost} />
          </Suspense>
        </SceneErrorBoundary>
      ) : (
        <SceneStill />
      )}
    </div>
  );
}
