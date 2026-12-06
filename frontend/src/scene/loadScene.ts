// The one door to the 3D code. Everything that imports three or
// react-three-fiber sits behind this dynamic import, so it ships as its own
// chunk; scripts/check-bundle.mjs fails the build if it leaks into the first
// load.
export const loadScene = () => import('./PlaceholderScene');
