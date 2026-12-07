export type Rgb = [number, number, number];

// A colour as the browser reports a computed one ("rgb(30, 30, 30)",
// "rgba(…)") or as a token is written ("#ff5a00"), as three numbers from 0
// to 1. Undefined for anything else, so the caller keeps what it had.
export function parseCssColor(value: string): Rgb | undefined {
  const text = value.trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(text);
  // Fully transparent is no colour at all ("rgba(0, 0, 0, 0)" is how the
  // browser reports `transparent`): not black.
  if (rgb && rgb[4] !== undefined && Number.parseFloat(rgb[4]) === 0) return undefined;
  if (rgb) return [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255];
  return undefined;
}
