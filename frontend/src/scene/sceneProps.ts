import type { SceneTier } from '../motion/qualityTier';

// What the lazy scene is given. Kept out of the scene's own file so
// SceneMount can use the type without importing 3D code.
export type SceneProps = {
  tier: SceneTier;
  // The browser took the WebGL context away (GPU reset, too many contexts).
  onContextLost: () => void;
};
