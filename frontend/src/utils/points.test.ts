import { describe, expect, it } from 'vitest';
import { parsePoints } from './points';

describe('parsePoints', () => {
  it.each([
    ['1', 1n],
    ['40', 40n],
    ['  7  ', 7n],
    ['007', 7n],
    // Larger than Number.MAX_SAFE_INTEGER stays exact as a bigint.
    ['90071992547409930', 90071992547409930n],
  ])('accepts %j', (input, expected) => {
    expect(parsePoints(input)).toBe(expected);
  });

  it.each(['', ' ', '0', '-5', '1.5', '1e3', 'abc', '12abc', '0x10'])(
    'rejects %j',
    (input) => {
      expect(parsePoints(input)).toBeUndefined();
    },
  );
});
