import {
  CanvasTexture,
  DoubleSide,
  DynamicDrawUsage,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  Vector3,
} from 'three';
import type { SceneTier } from '../motion/qualityTier';
import { parseCssColor, type Rgb } from './cssColor';
import {
  createUnit,
  glyphIndex,
  holdFor,
  leafAngle,
  LETTERS,
  NUMBERS,
  nudge,
  stepUnit,
  waveDelay,
  type Landing,
  type Unit,
} from './flapModel';
import { ATLAS_COLUMNS, ATLAS_ROWS, CELL_EM } from './glyphAtlas';

// The 3D board. It has no state of its own about the game: every frame it
// reads the tiles of the DOM board (each element with data-tile inside the
// face: where it is, its letter, its computed colours, whether it has
// focus) and draws a hinged split-flap unit in the place of each. What the
// tiles say is decided in one place, the DOM, so the two can't disagree, and
// hover, focus, disabled and picked looks all come from the stylesheet.
//
// The scene's units are CSS pixels, with the origin at the face's centre, so
// a DOM rectangle is a 3D rectangle with no conversion.
//
// One instanced mesh, one material. Every quad is hinged on its bottom edge
// at the tile's middle line: lying up (angle 0) it is the tile's upper half,
// lying down (pi) the lower half, and the leaf is the one in between. Its
// front shows the upper half of one glyph, its back the lower half of
// another, which is all a split-flap is.

const MAX_TILES = 16;
const CHIPS = { lite: 12, full: 26 } as const;
const MAX_CHIPS = CHIPS.full;
const INSTANCES = MAX_TILES * 3 + MAX_CHIPS;

// The wait between neighbours when a row follows a new word (ms).
const ROW_STAGGER_MS = 26;
// A turning unit spins at least this long before the settling wave reaches
// it, however fast the result came.
const WAVE_LEAD_MS = 100;
// The board coming alive: a push on every leaf, left to right.
const WAKE_STAGGER_MS = 45;
const WAKE_PUSH = 2.4;
// It starts after the DOM tiles have stepped aside (a few frames), so no
// leaf is seen lifting behind a tile that is still there.
const WAKE_AFTER_MS = 120;
// Blank flaps ticking over while nothing else moves: the leaf lifts and
// drops. It never shows a letter, which would read as part of the headline.
const TICK_EVERY_MS = [1400, 4000] as const;
const TICK_PUSH = 3;
// How far the win washes a flap towards the brand colour. Its letter keeps
// its own colour, so the words stay readable all the way through.
const WASH = 0.5;
// The pointer ruffles leaves this close to it (px), harder the faster it goes.
const RUFFLE_RADIUS = 110;
const RUFFLE_PUSH = 0.9;
// How far the board leans: with the pointer, and with the page's scroll
// (radians).
const LEAN_POINTER = new Vector2(0.05, 0.035);
const LEAN_SCROLL = 0.1;
// The shutter's slats, as Board.css draws them: a line every --space-2.
const SLAT_EVERY_PX = 8;
const SLAT_LINE_PX = 2;
const SLAT_STRENGTH = 0.4;
// The win's chips: their size in parts of the played tile's width, as the DOM
// board sizes its own (px/s, ms).
const CHIP_SIZE = new Vector2(0.11, 0.14);
const CHIP_SPEED = [260, 620] as const;
const CHIP_GRAVITY = 1500;
const CHIP_LIFE_MS = 850;

const VERTEX = /* glsl */ `
  attribute vec2 aSize;
  attribute vec2 aGlyph;
  attribute vec3 aBg;
  attribute vec3 aFg;
  attribute vec3 aRing;
  attribute vec4 aLook;
  attribute vec4 aFx;
  attribute vec2 aType;
  varying vec2 vUv;
  varying vec2 vSize;
  varying vec2 vGlyph;
  varying vec3 vBg;
  varying vec3 vFg;
  varying vec3 vRing;
  varying vec4 vLook;
  varying vec4 vFx;
  varying vec2 vType;
  void main() {
    vUv = uv;
    vSize = aSize;
    vGlyph = aGlyph;
    vBg = aBg;
    vFg = aFg;
    vRing = aRing;
    vLook = aLook;
    vFx = aFx;
    vType = aType;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

// aLook: shade of the front, shade of the back, corner radius, 1 for a
//        tile's half (0 for a chip, which is a plain card)
// aFx:   shutter (0 to 1, from the top), ring (0 none, 1 the focus ring,
//        2 the ring on the tile's edge), wash (0 to 1), opacity
// aType: font size, unused
const FRAGMENT = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform vec2 uGrid;
  uniform float uCellEm;
  uniform vec3 uBrand;
  uniform vec3 uSlat;
  varying vec2 vUv;
  varying vec2 vSize;
  varying vec2 vGlyph;
  varying vec3 vBg;
  varying vec3 vFg;
  varying vec3 vRing;
  varying vec4 vLook;
  varying vec4 vFx;
  varying vec2 vType;
  void main() {
    bool front = gl_FrontFacing;
    bool isHalf = vLook.w > 0.5;
    // Where this pixel is on the whole tile, bottom (0) to top (1): the
    // front of a quad is the tile's upper half, its back the lower half.
    float tileV = isHalf ? (front ? 0.5 + 0.5 * vUv.y : 0.5 - 0.5 * vUv.y) : vUv.y;
    // The same in pixels from the tile's centre.
    vec2 p = (vec2(vUv.x, tileV) - 0.5) * vSize;

    // The tile's rounded outline.
    vec2 q = abs(p) - vSize * 0.5 + vLook.z;
    float edge = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - vLook.z;
    float alpha = 1.0 - smoothstep(-0.6, 0.6, edge);
    // The split between the two halves.
    if (isHalf) alpha *= smoothstep(0.2, 0.9, abs(p.y));
    if (alpha < 0.01) discard;

    vec3 bg = mix(vBg, uBrand, vFx.z);
    vec3 fg = vFg;

    float glyph = front ? vGlyph.x : vGlyph.y;
    float ink = 0.0;
    if (glyph > 0.5) {
      vec2 g = p / (vType.x * uCellEm) + 0.5;
      if (g.x > 0.0 && g.x < 1.0 && g.y > 0.0 && g.y < 1.0) {
        // Rounded first: an index on a column boundary must not land a hair
        // short of it.
        float index = floor(glyph + 0.5);
        float row = floor((index + 0.5) / uGrid.x);
        float column = index - row * uGrid.x;
        ink = texture2D(uAtlas, vec2((column + g.x) / uGrid.x, (uGrid.y - row - 1.0 + g.y) / uGrid.y)).a;
      }
    }
    // The shutter's slats, coming down from the top edge: fainter than the
    // numeral, which stays whole on top of them.
    float fromTop = vSize.y * 0.5 - p.y;
    float slat = fromTop < vFx.x * vSize.y && mod(fromTop, uSlat.x) < uSlat.y ? uSlat.z : 0.0;
    vec3 colour = mix(bg, fg, max(ink, slat));

    // A ring: on the tile's edge (the drawn number), or inside it where the
    // stylesheet puts the focus ring.
    if (vFx.y > 1.5) {
      if (edge > -2.0) colour = vRing;
    } else if (vFx.y > 0.5 && edge < -2.0 && edge > -4.0) colour = vRing;

    colour *= front ? vLook.x : vLook.y;
    gl_FragColor = vec4(colour, alpha * vFx.w);
  }
`;

type Tile = {
  unit: Unit;
  // Its place among the tiles, for staggers.
  order: number;
  x: number;
  y: number;
  width: number;
  height: number;
  font: number;
  radius: number;
  target: string;
  numbered: boolean;
  // Follows the board's spin and the settling wave. The played tile doesn't:
  // it is what the others turn around.
  turns: boolean;
  bg: Rgb;
  fg: Rgb;
  ring: Rgb;
  // 0 none, 1 the focus ring, 2 the ring on the edge (the shader's aFx.y).
  ringed: number;
  shutter: number;
  shutterTarget: number;
  wakeAt: number;
  seen: number;
};

type Chip = {
  bornAt: number;
  position: Vector3;
  velocity: Vector3;
  turn: Euler;
  spin: Vector3;
};

export type Pointer = {
  // In the viewport, or undefined until it has moved.
  x: number | undefined;
  y: number;
  // Pixels per millisecond. Set by whoever follows the pointer; the wall
  // lets it fade, so a pointer at rest stops ruffling.
  speed: number;
};

export type Wall = {
  // What to put in the scene.
  object: Group;
  // The glyph atlas and the two brand colours arrive once the page's display
  // face has loaded; nothing is drawn before.
  setAtlas: (atlas: HTMLCanvasElement, brand: Rgb) => void;
  // One frame: reads the face's tiles and moves everything. True once the
  // board is drawn in full, so the DOM tiles can step aside.
  frame: (face: HTMLElement, now: number, dt: number, pointer: Pointer | undefined) => boolean;
  // Takes the board off the screen at once: after a failure nothing
  // half-drawn is left over the DOM tiles.
  hide: () => void;
  dispose: () => void;
};

function ease(from: Rgb, to: Rgb, k: number) {
  from[0] += (to[0] - from[0]) * k;
  from[1] += (to[1] - from[1]) * k;
  from[2] += (to[2] - from[2]) * k;
}

function between([low, high]: readonly [number, number]) {
  return low + Math.random() * (high - low);
}

export function createWall(tier: SceneTier): Wall {
  const geometry = new PlaneGeometry(1, 1);
  // Hinged on its bottom edge: y runs from 0 at the hinge to 1.
  geometry.translate(0, 0.5, 0);

  const attribute = (name: string, size: number) => {
    const value = new InstancedBufferAttribute(new Float32Array(INSTANCES * size), size);
    value.setUsage(DynamicDrawUsage);
    geometry.setAttribute(name, value);
    return value;
  };
  const aSize = attribute('aSize', 2);
  const aGlyph = attribute('aGlyph', 2);
  const aBg = attribute('aBg', 3);
  const aFg = attribute('aFg', 3);
  const aRing = attribute('aRing', 3);
  const aLook = attribute('aLook', 4);
  const aFx = attribute('aFx', 4);
  const aType = attribute('aType', 2);

  const material = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uAtlas: { value: null },
      uGrid: { value: new Vector2(ATLAS_COLUMNS, ATLAS_ROWS) },
      uCellEm: { value: CELL_EM },
      uBrand: { value: new Vector3(1, 1, 1) },
      uSlat: { value: new Vector3(SLAT_EVERY_PX, SLAT_LINE_PX, SLAT_STRENGTH) },
    },
    side: DoubleSide,
    transparent: true,
    // Drawn in instance order instead: upper halves, lower halves, leaves,
    // chips. Nothing else is in the scene.
    depthTest: false,
    depthWrite: false,
  });

  const mesh = new InstancedMesh(geometry, material, INSTANCES);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  const object = new Group();
  object.add(mesh);
  object.visible = false;

  const tiles = new Map<string, Tile>();
  const chips: Chip[] = [];
  const colours = new Map<string, Rgb | undefined>();
  let texture: CanvasTexture | undefined;
  let brand: Rgb = [1, 1, 1];
  const chipSize = new Vector2();
  // Frames the board was drawn in, in a row.
  let drawn = 0;
  let frames = 0;
  let live = false;
  let payoff: string | undefined;
  let nextTick = 0;

  const matrix = new Matrix4();
  const scale = new Vector3();
  const hidden = new Matrix4().makeScale(0, 0, 0);

  const colourOf = (value: string) => {
    if (!colours.has(value)) {
      // A colour in transition is a new string every frame: the cache is
      // only worth keeping small.
      if (colours.size > 256) colours.clear();
      colours.set(value, parseCssColor(value));
    }
    return colours.get(value);
  };

  // Why the scene is leaving the board to the DOM, said once per reason: the
  // page shows nothing wrong, and it would otherwise be said every frame.
  const said = new Set<string>();
  const cannotDraw = (reason: string, detail: string) => {
    if (said.has(reason)) return;
    said.add(reason);
    console.warn(`3D scene can't draw the board (${detail}), the DOM board stays.`);
  };

  // One quad of a tile: hinged at the tile's middle, lying at `angle`.
  function quad(slot: number, tile: Tile, angle: number, front: number, back: number, shadeFront: number, shadeBack: number) {
    matrix.makeRotationX(angle).scale(scale.set(tile.width, tile.height / 2, 1)).setPosition(tile.x, tile.y, 0);
    mesh.setMatrixAt(slot, matrix);
    aSize.setXY(slot, tile.width, tile.height);
    aGlyph.setXY(slot, front, back);
    aBg.setXYZ(slot, tile.bg[0], tile.bg[1], tile.bg[2]);
    aFg.setXYZ(slot, tile.fg[0], tile.fg[1], tile.fg[2]);
    aRing.setXYZ(slot, tile.ring[0], tile.ring[1], tile.ring[2]);
    aLook.setXYZW(slot, shadeFront, shadeBack, tile.radius, 1);
    // The numbers aren't washed: the played tile stays the only orange one.
    aFx.setXYZW(slot, tile.shutter, tile.ringed, tile.numbered ? 0 : tile.unit.flash * WASH, 1);
    aType.setXY(slot, tile.font, 0);
  }

  function burst(from: Tile, now: number) {
    chips.length = 0;
    chipSize.copy(CHIP_SIZE).multiplyScalar(from.width);
    for (let index = 0; index < CHIPS[tier]; index += 1) {
      const direction = Math.random() * Math.PI * 2;
      const speed = between(CHIP_SPEED);
      chips.push({
        bornAt: now,
        position: new Vector3(from.x, from.y, 4),
        // Thrown outward and up, and a little towards the eye.
        velocity: new Vector3(Math.cos(direction) * speed, Math.sin(direction) * speed + 260, between([40, 220])),
        turn: new Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6),
        spin: new Vector3(between([-11, 11]), between([-11, 11]), between([-7, 7])),
      });
    }
  }

  function read(face: HTMLElement, now: number, k: number) {
    const board = face.parentElement;
    const locking = board?.classList.contains('locking') ?? false;
    const locked = board?.classList.contains('locked') ?? false;
    const faceRect = face.getBoundingClientRect();
    const centreX = faceRect.left + faceRect.width / 2;
    const centreY = faceRect.top + faceRect.height / 2;
    let played: string | undefined;
    let landing: Landing | undefined;
    let order = 0;
    // False when any tile on the face can't be drawn as the DOM shows it.
    // The scene then draws nothing and the DOM board stays: a tile must
    // never be missing from both.
    let complete = true;

    for (const element of face.querySelectorAll<HTMLElement>('[data-tile]')) {
      const key = element.dataset.tile;
      const rect = element.getBoundingClientRect();
      // Not laid out: not on the DOM board either.
      if (rect.width === 0 || rect.height === 0) continue;
      if (!key || order >= MAX_TILES) {
        if (!key) cannotDraw('key', 'a tile has no data-tile name');
        else cannotDraw('count', `more than ${MAX_TILES} tiles`);
        complete = false;
        continue;
      }
      const style = getComputedStyle(element);
      const target = (element.textContent ?? '').trim().charAt(0) || ' ';
      const classes = element.classList;
      const bg = colourOf(style.backgroundColor);
      const fg = colourOf(style.color);
      const font = Number.parseFloat(style.fontSize);
      if (!bg || !fg || !(font > 0)) {
        if (!bg) cannotDraw('colour', `tile ${key} has the background "${style.backgroundColor}"`);
        else if (!fg) cannotDraw('colour', `tile ${key} has the colour "${style.color}"`);
        else cannotDraw('font', `tile ${key} has the font size "${style.fontSize}"`);
        complete = false;
      }

      let tile = tiles.get(key);
      if (!tile) {
        tile = {
          unit: createUnit(target),
          order,
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          font: 0,
          radius: 0,
          target,
          numbered: key.startsWith('number'),
          turns: false,
          bg: bg ? [...bg] : [0, 0, 0],
          fg: fg ? [...fg] : [1, 1, 1],
          ring: [1, 1, 1],
          ringed: 0,
          shutter: 0,
          shutterTarget: 0,
          wakeAt: 0,
          seen: 0,
        };
        tiles.set(key, tile);
      }
      tile.order = order;
      tile.seen = frames;
      tile.x = rect.left + rect.width / 2 - centreX;
      tile.y = centreY - (rect.top + rect.height / 2);
      tile.width = rect.width;
      tile.height = rect.height;
      tile.font = font > 0 ? font : 0;
      tile.radius = Number.parseFloat(style.borderTopLeftRadius) || 0;
      tile.target = target;
      const inPlay = classes.contains('lit') || classes.contains('missed') || classes.contains('selected');
      // A flap always turns; a number's tile only when it is a still one
      // that isn't the played one (a button is there to be read).
      tile.turns = !tile.numbered || (element.tagName === 'SPAN' && !inPlay);
      if (bg) ease(tile.bg, bg, k);
      if (fg) ease(tile.fg, fg, k);
      // The loss rings the number that was drawn (Board.css), in the tile's
      // own text colour; otherwise the focus ring, where there is focus.
      if (classes.contains('drawn')) {
        tile.ringed = 2;
        tile.ring = fg ?? tile.ring;
      } else if (element.matches(':focus-visible')) {
        tile.ringed = 1;
        tile.ring = colourOf(style.outlineColor) ?? tile.ring;
      } else {
        tile.ringed = 0;
      }
      tile.shutterTarget = (locking && classes.contains('selected')) || (locked && classes.contains('lit')) ? 1 : 0;

      // The payoff is whatever tile the DOM board is playing it on.
      if (classes.contains('stamp')) [played, landing] = [key, 'flash'];
      else if (classes.contains('droop')) [played, landing] = [key, 'sag'];
      order += 1;
    }

    for (const [key, tile] of tiles) {
      if (tile.seen !== frames) tiles.delete(key);
    }

    if (played !== payoff) {
      const origin = played ? tiles.get(played) : undefined;
      if (origin) {
        // The settling wave: everything keeps turning, then lands outward
        // from the played tile.
        const distance = (tile: Tile) => Math.hypot(tile.x - origin.x, tile.y - origin.y);
        const farthest = Math.max(...[...tiles.values()].map(distance));
        for (const tile of tiles.values()) {
          const wait = tile.turns ? WAVE_LEAD_MS + waveDelay(distance(tile), farthest) : 0;
          holdFor(tile.unit, now + wait, landing);
        }
        if (landing === 'flash') burst(origin, now);
      } else {
        // Cut short (a key, a click): everything lands now.
        for (const tile of tiles.values()) tile.unit.holdUntil = Math.min(tile.unit.holdUntil, now);
      }
      payoff = played;
    }

    return { spinning: board?.classList.contains('spinning') ?? false, faceRect, complete };
  }

  function frame(face: HTMLElement, now: number, dt: number, pointer: Pointer | undefined) {
    if (!texture) return false;
    frames += 1;
    const k = 1 - Math.exp(-dt / 70);
    const { spinning, faceRect, complete } = read(face, now, k);
    if (tiles.size === 0 || !complete) {
      // Nothing of the scene's is left on screen while the DOM board shows,
      // and it wakes again when it comes back.
      object.visible = false;
      live = false;
      drawn = 0;
      return false;
    }

    if (!live) {
      live = true;
      for (const tile of tiles.values()) tile.wakeAt = now + WAKE_AFTER_MS + tile.order * WAKE_STAGGER_MS;
      nextTick = now + between(TICK_EVERY_MS);
    }

    // A blank flap ticks over now and then.
    if (!spinning && !payoff && now >= nextTick) {
      const blanks = [...tiles.values()].filter(
        (tile) => !tile.numbered && tile.target === ' ' && tile.unit.shown === ' ' && !tile.unit.next,
      );
      const pick = blanks[Math.floor(Math.random() * blanks.length)];
      if (pick) nudge(pick.unit, TICK_PUSH);
      nextTick = now + between(TICK_EVERY_MS);
    }

    if (pointer) pointer.speed *= Math.exp(-dt / 160);
    const pointerX = pointer?.x === undefined ? undefined : pointer.x - (faceRect.left + faceRect.width / 2);
    const pointerY = pointer ? faceRect.top + faceRect.height / 2 - pointer.y : 0;

    for (const tile of tiles.values()) {
      const { unit } = tile;
      if (tile.wakeAt && now >= tile.wakeAt) {
        nudge(unit, WAKE_PUSH);
        tile.wakeAt = 0;
      }
      if (pointer && pointerX !== undefined && pointer.speed > 0.05 && !unit.next) {
        const near = 1 - Math.hypot(tile.x - pointerX, tile.y - pointerY) / RUFFLE_RADIUS;
        if (near > 0) nudge(unit, near * Math.min(pointer.speed, 3) * RUFFLE_PUSH * (dt / 16));
      }
      stepUnit(unit, {
        now,
        dt,
        target: tile.target,
        spin: spinning && tile.turns,
        pool: tile.numbered ? NUMBERS : LETTERS,
        delay: tile.order * ROW_STAGGER_MS,
        random: Math.random,
      });
      tile.shutter += (tile.shutterTarget - tile.shutter) * (1 - Math.exp(-dt / 160));

      const angle = leafAngle(unit);
      const flipping = unit.next !== undefined;
      const shown = glyphIndex(unit.shown);
      const next = flipping ? glyphIndex(unit.next ?? ' ') : shown;
      const slot = tile.order;
      // The upper half, uncovered as the leaf falls: in its shadow at first.
      quad(slot, tile, 0, next, next, flipping ? 0.5 + 0.5 * unit.progress : angle > 0 ? 0.62 : 1, 1);
      // The lower half, a little darker than the upper, as lit from above.
      quad(MAX_TILES + slot, tile, Math.PI, shown, shown, 1, 0.93);
      // The leaf catches the light as it comes forward.
      quad(MAX_TILES * 2 + slot, tile, angle, shown, next, 1 + 0.16 * Math.sin(angle), 0.68 + 0.25 * (angle / Math.PI));
    }
    for (let slot = tiles.size; slot < MAX_TILES; slot += 1) {
      mesh.setMatrixAt(slot, hidden);
      mesh.setMatrixAt(MAX_TILES + slot, hidden);
      mesh.setMatrixAt(MAX_TILES * 2 + slot, hidden);
    }

    // The chips: thrown, tumbling, falling, gone.
    const seconds = dt / 1000;
    for (let index = 0; index < MAX_CHIPS; index += 1) {
      const slot = MAX_TILES * 3 + index;
      const chip = chips[index];
      const age = chip ? (now - chip.bornAt) / CHIP_LIFE_MS : 1;
      if (!chip || age >= 1) {
        mesh.setMatrixAt(slot, hidden);
        continue;
      }
      chip.velocity.y -= CHIP_GRAVITY * seconds;
      chip.position.addScaledVector(chip.velocity, seconds);
      chip.turn.x += chip.spin.x * seconds;
      chip.turn.y += chip.spin.y * seconds;
      chip.turn.z += chip.spin.z * seconds;
      matrix.makeRotationFromEuler(chip.turn).scale(scale.set(chipSize.x, chipSize.y, 1)).setPosition(chip.position);
      mesh.setMatrixAt(slot, matrix);
      aSize.setXY(slot, chipSize.x, chipSize.y);
      aGlyph.setXY(slot, 0, 0);
      aBg.setXYZ(slot, brand[0], brand[1], brand[2]);
      aLook.setXYZW(slot, 1, 0.72, 1.5, 0);
      aFx.setXYZW(slot, 0, 0, 0, Math.min(1, (1 - age) * 3.5));
    }
    if (chips.length > 0 && now - chips[0].bornAt >= CHIP_LIFE_MS) chips.length = 0;

    mesh.instanceMatrix.needsUpdate = true;
    for (const value of [aSize, aGlyph, aBg, aFg, aRing, aLook, aFx, aType]) value.needsUpdate = true;

    // The lean: towards the pointer where there is one, and with the page.
    const settle = 1 - Math.exp(-dt / 220);
    // Upright at the top of the page; it tips back as the page scrolls on.
    const scroll = Math.max(0, Math.min(1, window.scrollY / window.innerHeight));
    let leanX = -scroll * LEAN_SCROLL;
    let leanY = 0;
    if (pointerX !== undefined) {
      const clamp = (value: number) => Math.max(-1.2, Math.min(1.2, value));
      leanY = clamp(pointerX / (faceRect.width / 2)) * LEAN_POINTER.x;
      leanX += -clamp(pointerY / (faceRect.height / 2)) * LEAN_POINTER.y;
    }
    object.rotation.x += (leanX - object.rotation.x) * settle;
    object.rotation.y += (leanY - object.rotation.y) * settle;

    object.visible = true;
    // Drawn, with its shader compiled, before the DOM tiles step aside.
    drawn += 1;
    return drawn > 2;
  }

  return {
    object,
    setAtlas(atlas, brandColour) {
      texture?.dispose();
      texture = new CanvasTexture(atlas);
      material.uniforms.uAtlas.value = texture;
      material.uniforms.uBrand.value.set(...brandColour);
      brand = brandColour;
    },
    frame,
    hide() {
      object.visible = false;
      live = false;
      drawn = 0;
    },
    dispose() {
      texture?.dispose();
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
