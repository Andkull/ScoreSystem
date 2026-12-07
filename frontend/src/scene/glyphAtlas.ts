import { GLYPHS } from './flapModel';

// The board's characters drawn once, on a 2D canvas, in the page's own
// display face: one square cell each, in the order of GLYPHS. The scene's
// shader cuts the halves of its flaps out of this. No font file or text
// library is downloaded for it.

export const ATLAS_COLUMNS = 8;
export const ATLAS_ROWS = Math.ceil(GLYPHS.length / ATLAS_COLUMNS);
// A cell's side in ems: room around the tallest glyph, so neighbours never
// bleed into each other when the texture is scaled down.
export const CELL_EM = 1.3;

// How long to wait for the display face before drawing with what there is.
const FONT_WAIT_MS = 2500;

export type GlyphFont = {
  family: string;
  weight: string;
};

// Draws the atlas. `cell` is a cell's side in canvas pixels.
export async function drawGlyphAtlas(font: GlyphFont, cell: number): Promise<HTMLCanvasElement> {
  const size = cell / CELL_EM;
  const css = `${font.weight} ${size}px ${font.family}`;
  // The face is declared in CSS and may not be loaded yet: wait for it, but
  // not for ever. Drawn with a fallback face the board still reads.
  await Promise.race([
    document.fonts.load(css, GLYPHS).catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, FONT_WAIT_MS)),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = cell * ATLAS_COLUMNS;
  canvas.height = cell * ATLAS_ROWS;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No 2D canvas for the glyph atlas');

  context.font = css;
  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';
  context.fillStyle = '#fff';
  // Where CSS puts the baseline of a line as tall as its font size: the
  // face's own ascent and descent, centred. The same for every glyph.
  const metrics = context.measureText('H');
  const baseline = (metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2;
  // Without the face's metrics every glyph would be drawn nowhere: a blank
  // atlas, and a board of empty flaps. A failure instead, so the DOM board
  // stays.
  if (!Number.isFinite(baseline)) throw new Error('The glyph atlas could not measure the display face');

  [...GLYPHS].forEach((char, index) => {
    if (char === ' ') return;
    const x = (index % ATLAS_COLUMNS) * cell + cell / 2;
    const y = Math.floor(index / ATLAS_COLUMNS) * cell + cell / 2;
    context.fillText(char, x, y + baseline);
  });
  return canvas;
}
