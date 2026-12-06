let cached: boolean | undefined;

function probe(): boolean {
  // Checked first so an environment with no WebGL at all (jsdom) never
  // reaches getContext.
  if (typeof document === 'undefined' || typeof WebGLRenderingContext === 'undefined') {
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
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

// Whether this browser can draw WebGL. Probed once, on first use.
export function hasWebGL(): boolean {
  cached ??= probe();
  return cached;
}
