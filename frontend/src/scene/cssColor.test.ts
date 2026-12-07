import { describe, expect, it } from 'vitest';
import { parseCssColor } from './cssColor';

describe('parseCssColor', () => {
  it('reads a computed rgb colour', () => {
    expect(parseCssColor('rgb(255, 0, 51)')).toEqual([1, 0, 0.2]);
  });

  it('reads rgba and the space-separated form, ignoring alpha', () => {
    expect(parseCssColor('rgba(0, 255, 0, 0.5)')).toEqual([0, 1, 0]);
    expect(parseCssColor('rgb(0 0 255 / 50%)')).toEqual([0, 0, 1]);
  });

  it('reads a token written as hex, with the space a custom property keeps', () => {
    expect(parseCssColor(' #ff5a00')).toEqual([1, 90 / 255, 0]);
  });

  it('gives nothing for what it does not know', () => {
    expect(parseCssColor('')).toBeUndefined();
    expect(parseCssColor('transparent')).toBeUndefined();
    // How the browser reports `transparent`: no colour, not black.
    expect(parseCssColor('rgba(0, 0, 0, 0)')).toBeUndefined();
    expect(parseCssColor('color(srgb 1 0 0)')).toBeUndefined();
  });
});
