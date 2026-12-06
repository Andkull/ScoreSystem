import { describe, expect, it } from 'vitest';
import { onboardingStep, STEP_ORDER, type StepInput } from './onboardingStep';

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

// A registered player on the right network: every test changes one thing.
function input(overrides: Partial<StepInput> = {}): StepInput {
  return {
    walletInstalled: true,
    address: ACCOUNT,
    wrongChain: false,
    player: { registered: true },
    ...overrides,
  };
}

describe('onboardingStep', () => {
  it.each<[string, Partial<StepInput>, string]>([
    ['no wallet extension', { walletInstalled: false, address: undefined, player: undefined }, 'install'],
    ['a wallet, no account connected', { address: undefined, player: undefined }, 'connect'],
    ['a new account on another network', { wrongChain: true, player: { registered: false } }, 'switch'],
    ['player data not read yet', { player: undefined }, 'loading'],
    ['not registered', { player: { registered: false } }, 'register'],
    ['registered', {}, 'play'],
  ])('%s → %s', (_name, overrides, step) => {
    expect(onboardingStep(input(overrides))).toBe(step);
  });

  it('asks to connect first when the wallet is already on the wrong network', () => {
    expect(onboardingStep(input({ address: undefined, player: undefined, wrongChain: true }))).toBe(
      'connect',
    );
  });

  it('asks to switch before registering, and while the player is still unknown', () => {
    expect(onboardingStep(input({ wrongChain: true, player: undefined }))).toBe('switch');
    expect(onboardingStep(input({ wrongChain: true, player: { registered: false } }))).toBe(
      'switch',
    );
  });

  it('keeps the game in view for a registered player on the wrong network', () => {
    expect(onboardingStep(input({ wrongChain: true }))).toBe('play');
  });

  it("never offers Register before the player's data is read", () => {
    expect(onboardingStep(input({ player: undefined }))).not.toBe('register');
  });

  it('treats an account without a wallet extension as nothing to connect with', () => {
    expect(onboardingStep(input({ walletInstalled: false }))).toBe('install');
  });

  it('lists the steps a new player walks through, in order', () => {
    expect(STEP_ORDER).toEqual(['connect', 'switch', 'register', 'play']);
  });
});
