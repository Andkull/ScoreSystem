import { describe, expect, it } from 'vitest';
import {
  createUnit,
  FLIP_MS,
  glyphIndex,
  holdFor,
  leafAngle,
  LETTERS,
  SPIN_FLIP_MS,
  stepUnit,
  waveDelay,
  WAVE_MS,
  type StepInput,
  type Unit,
} from './flapModel';

// Always the first of the pool that isn't showing: no chance in the tests.
const first = () => 0;

function input(overrides: Partial<StepInput> = {}): StepInput {
  return { now: 0, dt: 16, target: ' ', spin: false, pool: LETTERS, delay: 0, random: first, ...overrides };
}

// Steps in 10 ms frames until `until` is true or the time runs out.
function run(unit: Unit, from: number, ms: number, overrides: Partial<StepInput>, until?: () => boolean) {
  let now = from;
  for (; now < from + ms; now += 10) {
    stepUnit(unit, input({ ...overrides, now, dt: 10 }));
    if (until?.()) break;
  }
  return now;
}

describe('glyphIndex', () => {
  it('maps the characters the board uses, and anything else to blank', () => {
    expect(glyphIndex(' ')).toBe(0);
    expect(glyphIndex('A')).toBeGreaterThan(0);
    expect(glyphIndex('9')).toBeGreaterThan(glyphIndex('A'));
    expect(glyphIndex('?')).toBe(0);
    expect(glyphIndex('')).toBe(0);
  });
});

describe('a flap unit', () => {
  it('rests on its character, leaf closed', () => {
    const unit = createUnit('A');
    stepUnit(unit, input({ target: 'A' }));
    expect(unit.shown).toBe('A');
    expect(unit.next).toBeUndefined();
    expect(leafAngle(unit)).toBe(0);
  });

  it('flips straight to a new digit, as a clock does', () => {
    const unit = createUnit('1');
    stepUnit(unit, input({ target: '2' }));
    expect(unit.next).toBe('2');
    expect(unit.shown).toBe('1');

    run(unit, 16, FLIP_MS + 40, { target: '2' });
    expect(unit.shown).toBe('2');
    expect(unit.next).toBeUndefined();
  });

  it('opens the leaf from shut to flat over one flip', () => {
    const unit = createUnit('1');
    stepUnit(unit, input({ target: '2' }));
    stepUnit(unit, input({ target: '2', now: 16, dt: FLIP_MS / 2 }));
    expect(leafAngle(unit)).toBeGreaterThan(0);
    expect(leafAngle(unit)).toBeLessThan(Math.PI);
  });

  it('passes through one other letter on the way to a new letter', () => {
    const unit = createUnit('P');
    const seen = new Set<string>();
    run(unit, 0, 1000, { target: 'Z' }, () => {
      if (unit.next) seen.add(unit.next);
      return unit.shown === 'Z' && !unit.next;
    });
    expect(unit.shown).toBe('Z');
    expect([...seen]).toEqual(['A', 'Z']);
  });

  it('waits for its turn in the row before it starts', () => {
    const unit = createUnit('1');
    stepUnit(unit, input({ target: '2', delay: 100 }));
    expect(unit.next).toBeUndefined();
    stepUnit(unit, input({ target: '2', delay: 100, now: 99 }));
    expect(unit.next).toBeUndefined();
    stepUnit(unit, input({ target: '2', delay: 100, now: 100 }));
    expect(unit.next).toBe('2');
  });

  it('keeps turning through the pool while spinning, never onto what it shows', () => {
    const unit = createUnit('A');
    const seen: string[] = [];
    let last = unit.shown;
    run(unit, 0, SPIN_FLIP_MS * 6, { target: 'A', spin: true }, () => {
      if (unit.shown !== last) seen.push((last = unit.shown));
      return false;
    });
    expect(seen.length).toBeGreaterThanOrEqual(4);
    seen.reduce((before, now) => {
      expect(now).not.toBe(before);
      return now;
    }, 'A');
  });

  it('settles on its target once the spin stops', () => {
    const unit = createUnit('A');
    const end = run(unit, 0, 300, { target: 'W', spin: true });
    run(unit, end, 1000, { target: 'W' }, () => unit.shown === 'W' && !unit.next);
    expect(unit.shown).toBe('W');
  });

  it('spins while held, then lands and flashes', () => {
    const unit = createUnit('A');
    holdFor(unit, 200, 'flash');
    run(unit, 0, 190, { target: 'W' });
    expect(unit.flash).toBe(0);
    // Still turning: not on its target yet, or on the way off it.
    expect(unit.shown !== 'W' || unit.next !== undefined).toBe(true);

    run(unit, 190, 1000, { target: 'W' }, () => unit.flash > 0);
    expect(unit.shown).toBe('W');
    expect(unit.flash).toBe(1);
  });

  it('lands a blank on a blank too, so the wave reaches every tile', () => {
    const unit = createUnit(' ');
    holdFor(unit, 0, 'flash');
    stepUnit(unit, input({ target: ' ', now: 1 }));
    expect(unit.flash).toBe(1);
  });

  it('sags and comes back to rest after a losing landing', () => {
    const unit = createUnit(' ');
    holdFor(unit, 0, 'sag');
    stepUnit(unit, input({ now: 1 }));
    let peak = 0;
    run(unit, 1, 3000, {}, () => {
      peak = Math.max(peak, leafAngle(unit));
      return false;
    });
    expect(peak).toBeGreaterThan(0.15);
    expect(peak).toBeLessThan(Math.PI / 2);
    expect(leafAngle(unit)).toBe(0);
    expect(unit.flash).toBe(0);
  });

  it('lets the flash fade out', () => {
    const unit = createUnit(' ');
    holdFor(unit, 0, 'flash');
    stepUnit(unit, input({ now: 1 }));
    run(unit, 1, 2000, {});
    expect(unit.flash).toBe(0);
  });
});

describe('waveDelay', () => {
  it('is nothing at the origin and grows with distance, up to the wave length', () => {
    expect(waveDelay(0, 500)).toBe(0);
    expect(waveDelay(250, 500)).toBeCloseTo(WAVE_MS / 2);
    expect(waveDelay(500, 500)).toBe(WAVE_MS);
    expect(waveDelay(900, 500)).toBe(WAVE_MS);
  });

  it('copes with a board of one tile', () => {
    expect(waveDelay(0, 0)).toBe(0);
  });
});
