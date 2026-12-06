import type { ReactNode, Ref } from 'react';

// Five flap cells per word, two words: the headline fits a 320px screen
// stacked and reads as one line of ten on a wide one.
const CELLS = 5;

type BoardProps = {
  // What the headline says, for screen readers and as the page's <h1>. Kept
  // steady while the flaps count down.
  title: string;
  // The two words on the flaps, five characters each at most.
  words: readonly [string, string];
  label: string;
  // Sits opposite the label: the game's status badge.
  aside?: ReactNode;
  // The dark face's second half: the number tiles.
  tiles?: ReactNode;
  // The console: every word, the one action and the status messages, on a
  // light surface where the message colours have their checked contrast.
  children: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
};

function cells(word: string) {
  return word.toUpperCase().slice(0, CELLS).padEnd(CELLS, ' ').split('');
}

// The hero (docs/design/directions.md, C "The Board"; references in
// docs/design/references/): a split-flap scoreboard as the one dark object on
// the page, with the game's words and action on a console under it. A still
// for now: the 3D board (#39) and the flips (#26, #40) take its place.
export function Board({ title, words, label, aside, tiles, children, headingRef }: BoardProps) {
  return (
    <section className='board' aria-labelledby='board-title'>
      <div className='boardFace'>
        <div className='boardTop'>
          <p className='boardLabel'>{label}</p>
          {aside}
        </div>
        <div className='boardDisplay'>
          {/* Takes focus when a step hands over to the game (stepFocus). */}
          <h1 id='board-title' className='flapHeadline' tabIndex={-1} ref={headingRef}>
            <span className='visuallyHidden'>{title}</span>
            {words.map((word, row) => (
              <span key={row} className='flapWord' aria-hidden='true'>
                {cells(word).map((char, cell) => (
                  <span key={cell} className={char === ' ' ? 'flap blank' : 'flap'}>
                    {char}
                  </span>
                ))}
              </span>
            ))}
          </h1>
          {tiles && <div className='boardTiles'>{tiles}</div>}
        </div>
      </div>
      <div className='boardConsole'>{children}</div>
    </section>
  );
}

const TILES = [1n, 2n, 3n];

type IdleTilesProps = {
  // The guess that is in (locked in, or just played): its tile is lit and
  // the other two go blank, as flaps not in play.
  lit?: bigint;
};

// The three numbers as a still, when none can be picked (a visitor, a guess
// already in, the cooldown): what the game is, at a glance, without three
// dead buttons. Decoration: the words beside it say the same.
export function IdleTiles({ lit }: IdleTilesProps) {
  return (
    <div className='idleTiles' aria-hidden='true'>
      {TILES.map((number) => (
        <span key={number.toString()} className={number === lit ? 'lit' : undefined}>
          {lit === undefined || number === lit ? number.toString() : ''}
        </span>
      ))}
    </div>
  );
}
