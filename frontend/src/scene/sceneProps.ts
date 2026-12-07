import type { RefObject } from 'react';
import type { SceneTier } from '../motion/qualityTier';

// What the lazy scene is given. Kept out of the scene's own file so
// SceneMount can use the type without importing 3D code.
export type SceneProps = {
  tier: SceneTier;
  // The board's dark face: the scene fills it, and draws the tiles it finds
  // in it (every element with data-tile; Board.tsx).
  face: RefObject<HTMLElement | null>;
  // True once the scene has drawn the board, so the DOM tiles can step
  // aside; false again when it stops (unmount, a lost context).
  onLive: (live: boolean) => void;
  // The browser took the WebGL context away (GPU reset, too many contexts).
  onContextLost: () => void;
};
