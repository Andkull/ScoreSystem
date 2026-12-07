// How much of the 3D a device gets.
//   still: no 3D at all; the scene's code is never downloaded
//   lite:  the lighter scene, for phones and low-powered machines
//   full:  everything
export type QualityTier = 'still' | 'lite' | 'full';

// The tiers that draw a scene.
export type SceneTier = Exclude<QualityTier, 'still'>;

export type TierInputs = {
  reducedMotion: boolean;
  webgl: boolean;
  // The person's own colours are forced on the page (Windows contrast
  // themes): a canvas would ignore them.
  forcedColors: boolean;
  coarsePointer: boolean;
  narrowViewport: boolean;
  // Chrome-only, in GB, capped at 8; undefined elsewhere.
  deviceMemory: number | undefined;
  hardwareConcurrency: number | undefined;
};

// At or below these a machine gets the lite scene.
const LOW_MEMORY_GB = 4;
const LOW_CORES = 4;

export function pickTier(inputs: TierInputs): QualityTier {
  // The person's setting wins over anything the device could do.
  if (inputs.reducedMotion || inputs.forcedColors || !inputs.webgl) return 'still';

  const lowPowered =
    (inputs.deviceMemory !== undefined && inputs.deviceMemory <= LOW_MEMORY_GB) ||
    (inputs.hardwareConcurrency !== undefined && inputs.hardwareConcurrency <= LOW_CORES);

  if (inputs.coarsePointer || inputs.narrowViewport || lowPowered) return 'lite';
  return 'full';
}
