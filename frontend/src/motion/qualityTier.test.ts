import { describe, expect, it } from 'vitest';
import { pickTier, type TierInputs } from './qualityTier';

// A capable laptop: everything on.
const laptop: TierInputs = {
  reducedMotion: false,
  webgl: true,
  forcedColors: false,
  coarsePointer: false,
  narrowViewport: false,
  deviceMemory: 8,
  hardwareConcurrency: 8,
};

describe('pickTier', () => {
  it('gives forced colours the still, whatever the device can do', () => {
    expect(pickTier({ ...laptop, forcedColors: true })).toBe('still');
  });

  it('gives a capable desktop the full scene', () => {
    expect(pickTier(laptop)).toBe('full');
  });

  it('treats unknown memory and core counts as capable', () => {
    expect(
      pickTier({ ...laptop, deviceMemory: undefined, hardwareConcurrency: undefined }),
    ).toBe('full');
  });

  it.each<[string, Partial<TierInputs>]>([
    ['a touch screen', { coarsePointer: true }],
    ['a narrow viewport', { narrowViewport: true }],
    ['4 GB of memory', { deviceMemory: 4 }],
    ['4 cores', { hardwareConcurrency: 4 }],
  ])('gives %s the lite scene', (_name, change) => {
    expect(pickTier({ ...laptop, ...change })).toBe('lite');
  });

  it('shows the still when reduced motion is on, whatever the device', () => {
    expect(pickTier({ ...laptop, reducedMotion: true })).toBe('still');
    expect(pickTier({ ...laptop, reducedMotion: true, coarsePointer: true })).toBe('still');
  });

  it('shows the still without WebGL', () => {
    expect(pickTier({ ...laptop, webgl: false })).toBe('still');
  });
});
