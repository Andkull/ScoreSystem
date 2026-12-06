import { lazy, Suspense, useState } from 'react';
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

  // The still tier never renders <Scene>, so its chunk is never requested.
  const drawScene = tier !== 'still' && !contextLost;

  return (
    <div className="sceneSlot" aria-hidden="true">
      {drawScene ? (
        <SceneErrorBoundary fallback={<SceneStill />}>
          <Suspense fallback={<SceneStill />}>
            <Scene tier={tier} onContextLost={() => setContextLost(true)} />
          </Suspense>
        </SceneErrorBoundary>
      ) : (
        <SceneStill />
      )}
    </div>
  );
}
