// Where the daily game stands, as one word. The board's headline, its motion
// and the 3D scene all read this, so they can never disagree.
//   attract    nobody is playing yet (a visitor, the steps before the game)
//   pick       a number can be chosen
//   locking    the commit is being sent
//   locked     a guess is in and can be revealed from this browser
//   revealing  the reveal is being sent: the suspense
//   won, lost  the result, read from the receipt
//   late       the reveal window closed on a commit
//   cooldown   only the clock is left
export type GameMoment =
  | 'attract'
  | 'pick'
  | 'locking'
  | 'locked'
  | 'revealing'
  | 'won'
  | 'lost'
  | 'late'
  | 'cooldown';

export type MomentInputs = {
  // The reveal's result, once its receipt is read.
  result: { won: boolean } | undefined;
  commitPending: boolean;
  revealPending: boolean;
  // There is a commit on chain and its secret is in this browser.
  revealable: boolean;
  committed: boolean;
  // The reveal window closed on the commit.
  expired: boolean;
  // A reveal is in flight, or mined while the player still shows its commit.
  revealSettling: boolean;
  onCooldown: boolean;
};

// The moment a registered player is in. The result comes first: it stays up
// while the cooldown it started already runs. A commit that can't be revealed
// from here (its secret is elsewhere) has no moment of its own: a new guess
// may replace it, so it reads as pick, or as the clock.
export function gameMoment(inputs: MomentInputs): Exclude<GameMoment, 'attract'> {
  if (inputs.result) return inputs.result.won ? 'won' : 'lost';
  if (inputs.commitPending) return 'locking';
  if (inputs.revealPending) return 'revealing';
  if (inputs.revealable) return 'locked';
  if (inputs.committed && inputs.expired && !inputs.revealSettling) return 'late';
  if (inputs.onCooldown) return 'cooldown';
  return 'pick';
}
