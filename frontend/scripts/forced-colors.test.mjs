import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Read from disk: stylesheets are imported only from App.tsx (check-styles).
// Vitest runs from frontend/ (its config lives there).
const css = readFileSync(resolve('src/components/reward/RewardComponent.css'), 'utf8');

// jsdom can't emulate forced colours, so this reads the stylesheet. In forced
// colours the browser drops backgrounds, and the shirt's tiles and the
// progress fill are nothing but backgrounds: without their own rules the card
// shows an empty plate and an empty bar.
function forcedColoursBlock(source) {
  const start = source.search(/@media\s*\(forced-colors:\s*active\)\s*\{/);
  if (start < 0) return '';
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  return '';
}

function rule(block, selector) {
  const at = block.indexOf(`${selector} {`);
  return at < 0 ? '' : block.slice(at, block.indexOf('}', at));
}

describe('reward card in forced colours', () => {
  const block = forcedColoursBlock(css);

  it('keeps the shirt tiles and the progress fill visible in system colours', () => {
    for (const selector of ['.prizeTile', '.rewardProgressBar div']) {
      expect(rule(block, selector)).toMatch(/forced-color-adjust:\s*none/);
    }
    // Lit tiles and the fill are drawn in a system colour, not a token
    // the browser would have overridden anyway.
    expect(rule(block, '.prizeTile.on')).toMatch(/background:\s*CanvasText/);
    expect(rule(block, '.prizePlate.claimed .prizeTile.on')).toMatch(/background:\s*Highlight/);
    expect(rule(block, '.rewardProgressBar div')).toMatch(/background:\s*Highlight/);
  });
});
