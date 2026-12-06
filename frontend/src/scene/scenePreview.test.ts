import { describe, expect, it } from 'vitest';
import { scenePreviewRequested } from './scenePreview';

describe('scenePreviewRequested', () => {
  it('is off by default', () => {
    expect(scenePreviewRequested('')).toBe(false);
    expect(scenePreviewRequested('?other=1')).toBe(false);
  });

  it('is on with ?scene, with or without a value', () => {
    expect(scenePreviewRequested('?scene')).toBe(true);
    expect(scenePreviewRequested('?scene=1')).toBe(true);
    expect(scenePreviewRequested('?a=b&scene')).toBe(true);
  });

  it('is not fooled by a parameter that only contains the word', () => {
    expect(scenePreviewRequested('?scenery=1')).toBe(false);
  });
});
