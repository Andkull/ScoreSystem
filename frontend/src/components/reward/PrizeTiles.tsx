import type { CSSProperties } from 'react';

// The prize as the board would show it: a T-shirt of small flap tiles on a
// dark plate (docs/design/directions.md, C "The Board", moment 4). One row
// per string; X is a tile of the shirt.
const SHIRT = [
  '..XX.XX..',
  '.XXXXXXX.',
  'XXXXXXXXX',
  'X.XXXXX.X',
  '..XXXXX..',
  '..XXXXX..',
  '..XXXXX..',
] as const;

const CELLS = SHIRT.flatMap((row) => [...row].map((cell) => cell === 'X'));
// How many tiles the shirt is made of.
const SHIRT_TILES = CELLS.filter(Boolean).length;
const COLUMNS = SHIRT[0].length;

// Each shirt tile's place counted from the top (the order the reveal runs
// in) and from the bottom row up (the order the points light them in).
const FROM_TOP = CELLS.map((shirt, cell) => (shirt ? CELLS.slice(0, cell).filter(Boolean).length : -1));
const FROM_BOTTOM = CELLS.map((shirt, cell) => {
  if (!shirt) return -1;
  const row = Math.floor(cell / COLUMNS);
  const below = CELLS.slice((row + 1) * COLUMNS).filter(Boolean).length;
  const before = CELLS.slice(row * COLUMNS, cell).filter(Boolean).length;
  return below + before;
});

export type PrizeState = 'locked' | 'unlocked' | 'claimed';

// What the chip on the plate says, and how it looks (the board's own chip).
// One literal class each, so the style check can see them.
const CHIP: Record<PrizeState, { text: string; className: string }> = {
  locked: { text: 'Locked', className: 'boardChip' },
  unlocked: { text: 'Unlocked', className: 'boardChip ready' },
  claimed: { text: 'Yours', className: 'boardChip' },
};

const STATE_CLASS: Record<PrizeState, string> = {
  locked: 'locked',
  unlocked: 'unlocked',
  claimed: 'claimed',
};

type PrizeTilesProps = {
  state: PrizeState;
  // How far the points have come towards the cost, 0 to 1. Only read while
  // locked: unlocked and claimed light the whole shirt.
  progress: number;
  // The claim was confirmed just now: the tiles turn over one by one into
  // the claimed shirt. Without it the claimed shirt is simply there.
  reveal: boolean;
};

// Decoration: the card's title, progress bar and status say all of it in
// words.
export function PrizeTiles({ state, progress, reveal }: PrizeTilesProps) {
  const lit = state === 'locked' ? Math.floor(SHIRT_TILES * Math.max(0, Math.min(1, progress))) : SHIRT_TILES;
  const chip = CHIP[state];
  const classes = ['prizePlate', STATE_CLASS[state], reveal && state === 'claimed' && 'reveal'].filter(Boolean);
  return (
    <div
      className={classes.join(' ')}
      data-prize={state}
      aria-hidden='true'
    >
      <div className='prizeShirt'>
        {CELLS.map((shirt, cell) =>
          shirt ? (
            <i
              key={cell}
              className={FROM_BOTTOM[cell] < lit ? 'prizeTile on' : 'prizeTile'}
              style={{ '--flap-index': FROM_TOP[cell] } as CSSProperties}
            />
          ) : (
            <i key={cell} />
          ),
        )}
      </div>
      <span className={chip.className}>{chip.text}</span>
    </div>
  );
}
