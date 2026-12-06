import type { Address } from 'viem';

// The one thing a visitor can do next. `install` and `loading` are not on the
// rail: the first belongs to the wallet step, the second is a short wait.
export type OnboardingStep = 'install' | 'connect' | 'switch' | 'loading' | 'register' | 'play';

export type StepInput = {
  // A wallet extension is in the page (hasWallet).
  walletInstalled: boolean;
  address?: Address;
  // Only true when the wallet's chain is known and isn't the app's (useNetwork).
  wrongChain: boolean;
  // Undefined until the player's data has been read.
  player?: { registered: boolean };
};

// The steps shown on the rail, in the order a new player meets them.
export const STEP_ORDER = ['connect', 'switch', 'register', 'play'] as const;

// Wallet, then network, then registration, then the game. Connecting comes
// before the network even if the wallet already reports a wrong one: without
// an account there is nothing to send, so nothing is paused yet. A player
// known to be registered keeps the game on a wrong network (with the switch
// banner above it): a locked-in guess or a result must not drop out of view.
export function onboardingStep({
  walletInstalled,
  address,
  wrongChain,
  player,
}: StepInput): OnboardingStep {
  if (!walletInstalled) return 'install';
  if (!address) return 'connect';
  if (wrongChain && !player?.registered) return 'switch';
  // Not `register`: until the read lands nobody knows, and the button would
  // flash for a registered player.
  if (!player) return 'loading';
  return player.registered ? 'play' : 'register';
}
