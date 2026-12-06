let cached: boolean | undefined;

function probe(): boolean {
  // Checked first so an environment with no WebGL at all (jsdom) never
  // reaches getContext.
  if (typeof document === 'undefined' || typeof WebGLRenderingContext === 'undefined') {
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    // A software renderer would pass a plain probe and then crawl: it gets
    // the still instead.
    const options: WebGLContextAttributes = { failIfMajorPerformanceCaveat: true };
    const context = canvas.getContext('webgl2', options) ?? canvas.getContext('webgl', options);
    if (!context) return false;
    // Hand the probe's context back straight away: browsers cap how many a
    // page may hold.
    context.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    // A blocked or broken GPU throws here in some browsers: no 3D then.
    return false;
  }
}

// Whether this browser can draw WebGL on real graphics hardware. Probed
// once, on first use (during a render: it is cheap, and the answer is kept).
export function hasWebGL(): boolean {
  cached ??= probe();
  return cached;
}
