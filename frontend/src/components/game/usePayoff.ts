import { useEffect, useState } from 'react';

export type Outcome = 'won' | 'lost';

// How long the payoff plays around a result. Under a second
// (docs/design/directions.md, "The flow never waits on motion").
export const PAYOFF_MS = 900;

// The result's one-off flourish: the outcome while it plays, else undefined.
// It plays only for a result that arrives while this is mounted, so a result
// already there on mount (a remount finds the stored one; StrictMode mounts
// twice) never replays it. It ends by itself, or at once on any key press or
// pointer press. Nothing waits on it: the result's words don't depend on it.
export function usePayoff(outcome: Outcome | undefined): Outcome | undefined {
  const [previous, setPrevious] = useState(outcome);
  const [playing, setPlaying] = useState<Outcome>();

  // Adjusted during render, so the payoff starts in the same commit as the
  // result it belongs to.
  if (previous !== outcome) {
    setPrevious(outcome);
    setPlaying(previous === undefined ? outcome : undefined);
  }

  useEffect(() => {
    if (!playing) return;
    const end = () => setPlaying(undefined);
    const timer = setTimeout(end, PAYOFF_MS);
    window.addEventListener('keydown', end);
    window.addEventListener('pointerdown', end);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', end);
      window.removeEventListener('pointerdown', end);
    };
  }, [playing]);

  return playing;
}
