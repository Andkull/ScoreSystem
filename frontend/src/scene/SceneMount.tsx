import { lazy, memo, Suspense, useCallback, useEffect, useState, type RefObject } from 'react';
import type { SceneTier } from '../motion/qualityTier';
import { useQualityTier } from '../motion/useQualityTier';
import { loadScene } from './loadScene';
import { SceneErrorBoundary } from './SceneErrorBoundary';
import { sceneFailure } from './sceneFailure';

const Scene = lazy(loadScene);

type SceneMountProps = {
  // The board's face, which the scene fills and reads its tiles from.
  face: RefObject<HTMLElement | null>;
  // Whether the scene is drawing the board right now. Must be stable (a
  // state setter): this component is memoised so the game's once-a-second
  // re-render never reaches the 3D.
  onLive: (live: boolean) => void;
};

// The slot the 3D lives in: laid over the board's face, behind its content,
// taking no space and no pointer. Decoration only: hidden from assistive
// technology, never in the tab order. With no scene (reduced motion, no
// WebGL, a failure, or while it loads) the slot is empty and the DOM board
// under it is the whole picture.
export const SceneMount = memo(function SceneMount({ face, onLive }: SceneMountProps) {
  const tier = useQualityTier();
  // A failure is remembered past this mount (sceneFailure.ts).
  const [gone, setGone] = useState(sceneFailure.failed);

  // Stable, so the scene's listener isn't re-attached on every render.
  const handleContextLost = useCallback(() => {
    sceneFailure.mark();
    // The page shows nothing wrong, so say it for whoever is debugging.
    console.warn('3D scene lost its WebGL context, showing the still instead until the page is reloaded.');
    setGone(true);
  }, []);

  // Off in this mount too: the boundary that caught it goes when the tier
  // turns still, and a new one would be handed the scene again.
  const handleFailed = useCallback(() => {
    sceneFailure.mark();
    setGone(true);
  }, []);

  // The tier to draw, or null for none. With null, <Scene> is never
  // rendered, so its chunk is never requested.
  const sceneTier: SceneTier | null = tier === 'still' || gone ? null : tier;

  // The scene says so itself when it stops; this covers a scene that never
  // got to, and costs nothing when it did.
  useEffect(() => {
    if (!sceneTier) onLive(false);
  }, [sceneTier, onLive]);

  return (
    <div className='sceneSlot' aria-hidden='true'>
      {sceneTier && (
        <SceneErrorBoundary onFailed={handleFailed}>
          <Suspense fallback={null}>
            <Scene tier={sceneTier} face={face} onLive={onLive} onContextLost={handleContextLost} />
          </Suspense>
        </SceneErrorBoundary>
      )}
    </div>
  );
});
