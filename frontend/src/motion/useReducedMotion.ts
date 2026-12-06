import { useMediaQuery } from './useMediaQuery';

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

// The one switch every script-driven animation reads (3D, GSAP, Motion,
// smooth scrolling): true means show the still version. CSS animations and
// transitions are already stopped by the media rule at the end of App.css.
export function useReducedMotion(): boolean {
  return useMediaQuery(REDUCED_MOTION_QUERY);
}
