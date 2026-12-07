import { useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import { SceneMount } from '../../scene/SceneMount';
import type { GameMoment } from '../game/gameMoment';

// Five flap cells per word, two words: the headline fits a 320px screen
// stacked and reads as one line of ten on a wide one.
const CELLS = 5;

// The lamps along the board's top edge: one lit per streak level, a week of
// them at most.
const LAMPS = 7;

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
  // Where the game stands (gameMoment): how the board moves. The words on it
  // never depend on this.
  moment?: GameMoment;
  // The player's win streak, for the lamps. Left out before there is a
  // player: no lamps then.
  streak?: number;
};

// How the board moves in a moment that has a motion of its own
// (Board.css). One literal word each, so the style check can see them.
const MOMENT_CLASS: Partial<Record<GameMoment, string>> = {
  locking: 'locking',
  locked: 'locked',
  revealing: 'spinning',
};

function cells(word: string) {
  return word.toUpperCase().slice(0, CELLS).padEnd(CELLS, ' ').split('');
}

// A tile's place in its row, for the stagger (--flap-index, tokens.css).
function atIndex(index: number): CSSProperties {
  return { '--flap-index': index } as CSSProperties;
}

// The hero (docs/design/directions.md, C "The Board"; references in
// docs/design/references/): a split-flap scoreboard as the one dark object on
// the page, with the game's words and action on a console under it.
//
// Every tile on the face carries data-tile. This DOM board is complete on
// its own: its flaps turn in CSS (#26). Where the device can draw it, the 3D
// scene (#39, src/scene) reads those same tiles and draws the board in their
// place, so the two can never say different things.
export function Board({
  title,
  words,
  label,
  aside,
  tiles,
  children,
  headingRef,
  moment = 'attract',
  streak,
}: BoardProps) {
  const faceRef = useRef<HTMLDivElement>(null);
  // The 3D scene is drawing the tiles: the DOM ones step aside (they keep
  // their place, their focus and their clicks). False again the moment the
  // scene stops, for whatever reason.
  const [sceneLive, setSceneLive] = useState(false);
  const classes = ['board', MOMENT_CLASS[moment], sceneLive && 'sceneLive'].filter(Boolean);
  return (
    <section className={classes.join(' ')} aria-labelledby='board-title'>
      <div className='boardFace' ref={faceRef}>
        <SceneMount face={faceRef} onLive={setSceneLive} />
        {/* Decoration: the standing card under the board says the streak in
            words. On the face's edge, so the board's height never changes. */}
        {streak !== undefined && (
          <div className='boardLamps' aria-hidden='true'>
            {Array.from({ length: LAMPS }, (_, lamp) => (
              <i key={lamp} className={lamp < streak ? 'lamp lit' : 'lamp'} />
            ))}
          </div>
        )}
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
                  <span
                    key={cell}
                    className={char === ' ' ? 'flap blank' : 'flap'}
                    data-tile={`flap-${row * CELLS + cell}`}
                    style={atIndex(row * CELLS + cell)}
                  >
                    {/* Keyed by its letter: a new letter is a new element,
                        which turns in (Board.css). The flap and the heading
                        stay the same elements, so focus is never lost. */}
                    <span key={char} className='flapGlyph'>
                      {char}
                    </span>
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

// The win's burst: how far each chip flies, in steps of the tile's own size
// (x, y), and how far it tumbles (turns). Fixed, not random: the same burst
// every time, and nothing to seed in tests.
const CHIPS: ReadonlyArray<readonly [number, number, number]> = [
  [-1.5, -1.1, -1.5],
  [-0.9, -1.7, 1],
  [-0.2, -1.4, -0.75],
  [0.5, -1.8, 1.25],
  [1.1, -1.2, -1],
  [1.6, -0.5, 1.5],
  [-1.7, -0.3, 0.75],
  [-1.2, 0.5, -1.25],
  [1.3, 0.4, 1],
  [0.2, 0.7, -0.5],
];

type IdleTilesProps = {
  // The guess that is in (locked in, or just played): the others go blank,
  // as flaps not in play.
  lit?: bigint;
  // The number that was drawn, once there is a result. The same as the
  // guess on a win. On a loss the guess's tile goes grey and this one shows
  // instead: a different picture, not the same one in another colour.
  // Means nothing without a guess.
  drawn?: bigint;
  // The result's one-off flourish is playing (usePayoff). Which one, the
  // win's or the loss's, is read from the two numbers, so it can't disagree
  // with them.
  playing?: boolean;
};

// The three numbers as a still, when none can be picked (a visitor, a guess
// already in, the cooldown): what the game is, at a glance, without three
// dead buttons. Decoration: the words beside it say the same.
export function IdleTiles({ lit, drawn, playing = false }: IdleTilesProps) {
  const lost = lit !== undefined && drawn !== undefined && drawn !== lit;
  const won = lit !== undefined && drawn === lit;
  const payoff = playing && (won ? 'won' : lost ? 'lost' : undefined);
  return (
    <div className='idleTiles' aria-hidden='true'>
      {TILES.map((number, index) => {
        const guessed = number === lit;
        const shown = lit === undefined || guessed || (lost && number === drawn);
        let tile: string | undefined;
        if (guessed) tile = lost ? 'missed' : 'lit';
        else if (lost && number === drawn) tile = 'drawn';
        // The payoff is on the played tile: a stamp and a burst for a win,
        // a droop for a loss.
        if (guessed && payoff) tile = `${tile} ${payoff === 'won' ? 'stamp' : 'droop'}`;
        return (
          <span
            key={number.toString()}
            className={tile}
            data-tile={`number-${index}`}
            style={atIndex(index)}
          >
            {shown ? number.toString() : ''}
            {guessed &&
              payoff === 'won' &&
              CHIPS.map(([x, y, turns], chip) => (
                <i
                  key={chip}
                  className='chip'
                  style={{ '--chip-x': x, '--chip-y': y, '--chip-turns': turns } as CSSProperties}
                />
              ))}
          </span>
        );
      })}
    </div>
  );
}
