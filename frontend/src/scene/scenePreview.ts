// The 3D slot holds a throwaway placeholder until the real board (#39), so
// it is opt-in: add ?scene to the page's address to see it. Visitors without
// the flag see nothing and download none of the 3D code.
export function scenePreviewRequested(search: string): boolean {
  return new URLSearchParams(search).has('scene');
}
