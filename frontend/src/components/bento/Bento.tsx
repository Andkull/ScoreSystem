import type { ReactNode } from 'react';
import type { GameConfig, PlayerData } from '../../blockchain/contractFunctions';
import { useNow } from '../../hooks/useNow';
import { cooldownLength } from '../../utils/format';
import { shownStreak } from '../../utils/streak';

// How many wins the streak row lights up before it only counts in digits.
const STREAK_LAMPS = 5;

function formatWhen(seconds: bigint) {
  return new Date(Number(seconds) * 1000).toLocaleString([], {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

type RulesProps = {
  // Undefined until the game settings load: the figures show as a dash.
  config?: GameConfig;
};

// For a visitor or an account that hasn't registered: what the game pays,
// how often it can be played and what the points are for, read from the
// contract.
export function Rules({ config }: RulesProps) {
  const wait = cooldownLength(config?.cooldownTime);
  return (
    <section className='bento rules' aria-labelledby='rules-title'>
      <h2 id='rules-title' className='visuallyHidden'>
        How it works
      </h2>
      <div className='statTile'>
        <p className='statLabel'>A right guess</p>
        <p className='statFigure'>{config ? `+${config.winReward.toString()}` : '—'}</p>
        <p className='statNote'>points, one number out of three</p>
      </div>
      <div className='statTile'>
        <p className='statLabel'>One guess every</p>
        <p className='statFigure'>{config ? (wait ?? '0h') : '—'}</p>
        <p className='statNote'>wins in a row build a streak</p>
      </div>
      <div className='statTile'>
        <p className='statLabel'>The prize</p>
        <p className='statFigure'>{config ? config.tshirtCost.toString() : '—'}</p>
        <p className='statNote'>points gets you the T-shirt</p>
      </div>
    </section>
  );
}

type StandingProps = {
  player: PlayerData;
  // The reward card, as the wide tile.
  children: ReactNode;
};

// For a registered player: points and win streak as small tiles, the reward
// as the wide one.
export function Standing({ player, children }: StandingProps) {
  const now = useNow();
  const streak = shownStreak(player, Math.floor(now / 1000));
  const lit = Number(streak > BigInt(STREAK_LAMPS) ? BigInt(STREAK_LAMPS) : streak);

  return (
    <section className='bento standing' aria-labelledby='standing-title'>
      <h2 id='standing-title' className='visuallyHidden'>
        Your standing
      </h2>
      <div className='statTile'>
        <p className='statLabel'>Your points</p>
        <p className='statFigure'>{player.score.toString()}</p>
        <p className='statNote'>
          {player.lastPlayed === 0n ? 'No guesses yet' : `Last guess ${formatWhen(player.lastPlayed)}`}
        </p>
      </div>
      <div className='statTile'>
        <p className='statLabel'>Win streak</p>
        <p className='statFigure'>{streak.toString()}</p>
        {/* The lamps repeat the figure above; the note carries the rest. */}
        <div className='streakLamps' aria-hidden='true'>
          {Array.from({ length: STREAK_LAMPS }, (_, lamp) => (
            <span key={lamp} className={lamp < lit ? 'streakLamp lit' : 'streakLamp'} />
          ))}
        </div>
        <p className='statNote'>
          {streak > 0n
            ? `Guess by ${formatWhen(player.streakDeadline)} to keep it. Best ${player.bestStreak.toString()}`
            : `Wins in a row. Best ${player.bestStreak.toString()}`}
        </p>
      </div>
      {children}
    </section>
  );
}
