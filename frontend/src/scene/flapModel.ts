// How one split-flap unit of the 3D board moves, with no 3D in it: plain
// numbers stepped once a frame, so it can be tested without a GPU. BoardScene
// draws what this says.
//
// A unit moves towards a target, never along a timeline: the target is
// whatever its DOM tile says right now (Board.tsx), so a result that arrives
// in 20 ms and one that takes 20 s both end on the right letter.

// Every character the board can show; the glyph atlas is drawn in this
// order. Anything else shows as a blank.
export const GLYPHS = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
export const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
// The three numbers of the game, for the tiles that draw one.
export const NUMBERS = '123';

export function glyphIndex(char: string): number {
  return Math.max(0, GLYPHS.indexOf(char === '' ? ' ' : char));
}

// One flap falling, and the quicker one of a unit that keeps turning.
export const FLIP_MS = 150;
export const SPIN_FLIP_MS = 95;
// How long the settling wave takes to cross the whole board.
export const WAVE_MS = 320;
const FLASH_MS = 280;
// The leaf's hinge as a spring: how hard it is pulled shut, how fast it
// loses its swing, and the push a losing landing gives it (radians, s).
const HINGE_PULL = 90;
const HINGE_DRAG = 7;
const HINGE_BOUNCE = 0.3;
const SAG_PUSH = 5;
const MAX_LIFT = 1.1;

export type Landing = 'flash' | 'sag';

export type Unit = {
  // On both halves at rest; on the lower half and the falling leaf's front
  // during a flip.
  shown: string;
  // Being flipped to: on the upper half and the leaf's back.
  next: string | undefined;
  // Of the flip under way, 0 to 1.
  progress: number;
  fast: boolean;
  // The last target seen, to notice a new one.
  aim: string;
  // Other letters still to pass through on the way to the target.
  hops: number;
  // No flip towards the target starts before this.
  startAt: number;
  // Keeps turning until this time, then lands.
  holdUntil: number;
  landing: Landing | undefined;
  // The win's wash of colour, 1 fading to 0.
  flash: number;
  // The leaf lifted off its rest, in radians, and how fast it is swinging.
  lift: number;
  swing: number;
};

export function createUnit(char: string): Unit {
  return {
    shown: char,
    next: undefined,
    progress: 0,
    fast: false,
    aim: char,
    hops: 0,
    startAt: 0,
    holdUntil: 0,
    landing: undefined,
    flash: 0,
    lift: 0,
    swing: 0,
  };
}

export type StepInput = {
  now: number;
  // Milliseconds since the last step.
  dt: number;
  // What the unit's DOM tile says.
  target: string;
  // The whole board is turning (a reveal is on its way).
  spin: boolean;
  // What a turning unit passes through.
  pool: string;
  // This unit's wait before following a new target: its place in the row.
  delay: number;
  random: () => number;
};

// The delay before a tile `distance` away from the played one settles.
export function waveDelay(distance: number, farthest: number): number {
  if (farthest <= 0) return 0;
  return Math.min(1, distance / farthest) * WAVE_MS;
}

// Keeps the unit turning until `until`, and says how it lands.
export function holdFor(unit: Unit, until: number, landing: Landing | undefined): void {
  unit.holdUntil = until;
  unit.landing = landing;
}

// A push on the leaf: the pointer passing, the board coming alive.
export function nudge(unit: Unit, push: number): void {
  unit.swing = Math.min(unit.swing + push, SAG_PUSH * 1.5);
}

function isLetter(char: string) {
  return LETTERS.includes(char);
}

function other(pool: string, not: string, random: () => number): string {
  const choices = [...pool].filter((char) => char !== not);
  return choices[Math.floor(random() * choices.length)] ?? not;
}

function start(unit: Unit, to: string, fast: boolean) {
  unit.next = to;
  unit.progress = 0;
  unit.fast = fast;
  // A flip takes the leaf: whatever swing it had is over.
  unit.lift = 0;
  unit.swing = 0;
}

function land(unit: Unit) {
  if (unit.landing === 'flash') unit.flash = 1;
  else if (unit.landing === 'sag') unit.swing = SAG_PUSH;
  unit.landing = undefined;
}

export function stepUnit(unit: Unit, input: StepInput): void {
  const { now, dt, target } = input;
  const seconds = dt / 1000;

  unit.flash = Math.max(0, unit.flash - dt / FLASH_MS);

  // The hinge: pulled shut, stopped by the half it rests on.
  if (unit.lift > 0 || unit.swing !== 0) {
    unit.swing += (-HINGE_PULL * unit.lift - HINGE_DRAG * unit.swing) * seconds;
    unit.lift = Math.min(MAX_LIFT, unit.lift + unit.swing * seconds);
    if (unit.lift <= 0) {
      unit.lift = 0;
      unit.swing = unit.swing < -0.4 ? -unit.swing * HINGE_BOUNCE : 0;
    }
  }

  if (target !== unit.aim) {
    unit.aim = target;
    // A letter on the way to another passes one in between; a number, or a
    // blank, goes straight there (a clock mustn't stutter).
    unit.hops = isLetter(unit.shown) && isLetter(target) ? 1 : 0;
    unit.startAt = now + input.delay;
  }

  if (unit.next !== undefined) {
    unit.progress += dt / (unit.fast ? SPIN_FLIP_MS : FLIP_MS);
    if (unit.progress < 1) return;
    unit.shown = unit.next;
    unit.next = undefined;
    unit.progress = 0;
  }

  if (input.spin || now < unit.holdUntil) {
    start(unit, other(input.pool, unit.shown, input.random), true);
    return;
  }

  if (unit.shown !== target) {
    if (now < unit.startAt) return;
    if (unit.hops > 0) {
      unit.hops -= 1;
      start(unit, other(input.pool, unit.shown, input.random), true);
    } else {
      start(unit, target, false);
    }
    return;
  }

  if (unit.landing) land(unit);
}

// The falling leaf's angle: 0 lying shut over the upper half, pi lying flat
// over the lower one. A flip falls like a thing with weight (slow, then
// fast); at rest it is whatever the hinge's swing says.
export function leafAngle(unit: Unit): number {
  if (unit.next !== undefined) {
    const p = Math.min(1, unit.progress);
    return p * p * Math.PI;
  }
  return unit.lift;
}
