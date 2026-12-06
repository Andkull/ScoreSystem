import { describe, expect, it } from 'vitest';
import { clockWords, cooldownLength, formatCooldown, formatDuration } from './format';

describe('formatDuration', () => {
  it('leaves the hours out under an hour', () => {
    expect(formatDuration(59)).toBe('0m 59s');
    expect(formatDuration(3_600)).toBe('1h 0m 0s');
    expect(formatDuration(86_340)).toBe('23h 59m 0s');
  });
});

describe('cooldown text', () => {
  it('gives whole hours short and anything else in full', () => {
    expect(cooldownLength(172_800n)).toBe('48h');
    expect(cooldownLength(5_400n)).toBe('1h 30m 0s');
    expect(formatCooldown(172_800n)).toBe('48h cooldown');
  });

  it('never shows a zero-hour cooldown', () => {
    expect(cooldownLength(0n)).toBeUndefined();
    expect(formatCooldown(0n)).toBe('No cooldown');
  });

  it('says nothing until the config loads', () => {
    expect(cooldownLength(undefined)).toBeUndefined();
    expect(formatCooldown(undefined)).toBeUndefined();
  });
});

describe('clockWords', () => {
  it('shows hours and minutes while more than an hour is left', () => {
    expect(clockWords(86_340)).toEqual(['23H', '59M']);
    expect(clockWords(3_600)).toEqual(['1H', '00M']);
  });

  it('shows minutes and seconds in the last hour', () => {
    expect(clockWords(3_599)).toEqual(['59M', '59S']);
    expect(clockWords(5)).toEqual(['00M', '05S']);
  });

  it('fits five cells for any cooldown under a thousand hours', () => {
    for (const word of clockWords(999 * 3_600 + 59 * 60)) expect(word.length).toBeLessThanOrEqual(5);
  });
});
