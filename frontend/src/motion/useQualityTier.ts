import { pickTier, type QualityTier } from './qualityTier';
import { useMediaQuery } from './useMediaQuery';
import { useReducedMotion } from './useReducedMotion';
import { hasWebGL } from './webgl';

const COARSE_POINTER_QUERY = '(pointer: coarse)';
const NARROW_VIEWPORT_QUERY = '(max-width: 767px)';
const FORCED_COLORS_QUERY = '(forced-colors: active)';

// deviceMemory isn't in TypeScript's DOM types (Chrome only).
type NavigatorWithMemory = Navigator & { deviceMemory?: number };

// The tier for this device right now. Follows the reduced-motion setting,
// the pointer type and the viewport width while mounted.
export function useQualityTier(): QualityTier {
  const reducedMotion = useReducedMotion();
  const coarsePointer = useMediaQuery(COARSE_POINTER_QUERY);
  const narrowViewport = useMediaQuery(NARROW_VIEWPORT_QUERY);
  const forcedColors = useMediaQuery(FORCED_COLORS_QUERY);

  const nav: NavigatorWithMemory | undefined =
    typeof navigator === 'undefined' ? undefined : navigator;

  return pickTier({
    reducedMotion,
    // Not probed when a setting already decides it.
    webgl: !reducedMotion && !forcedColors && hasWebGL(),
    forcedColors,
    coarsePointer,
    narrowViewport,
    deviceMemory: nav?.deviceMemory,
    hardwareConcurrency: nav?.hardwareConcurrency,
  });
}
