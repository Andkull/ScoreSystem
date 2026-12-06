import { useRef } from 'react';
import type { WalletNotice } from '../../blockchain/errors';
import type { NetworkState } from '../../hooks/useNetwork';
import { CheckIcon } from '../ui/Icons';
import { NetworkBanner } from './NetworkBanner';
import { STEP_ORDER, type OnboardingStep } from './onboardingStep';
import { useHandoffSource, useHandoffTarget } from './stepFocus';

// Where the wallet step sends someone without one.
const WALLET_DOWNLOAD_URL = 'https://metamask.io/download/';

const RAIL_LABELS: Record<(typeof STEP_ORDER)[number], string> = {
  connect: 'Wallet',
  switch: 'Network',
  register: 'Register',
  play: 'Guess',
};

// The rail position of each step: installing is part of the wallet step,
// and the wait for the player's record sits before registering.
const RAIL_STEP: Record<NextStepProps['step'], (typeof STEP_ORDER)[number]> = {
  install: 'connect',
  connect: 'connect',
  switch: 'switch',
  loading: 'register',
  register: 'register',
};

type NextStepProps = {
  step: Exclude<OnboardingStep, 'play'>;
  connecting: boolean;
  // Handles its own failures (useWallet), reporting them through the notice.
  onConnect: () => Promise<void>;
  // What the last connect attempt has to say, shown by its button.
  walletNotice?: WalletNotice;
  network: NetworkState;
  // The register write (useTransaction, owned by the page body so its
  // outcome outlives this panel).
  registering: boolean;
  canRegister: boolean;
  registerDescription?: string;
  onRegister: () => void;
  // The read of the player's record failed: the wait says so, instead of
  // still claiming to read. The retry is under the board (BodyComponent).
  loadFailed?: boolean;
};

type ConnectActionProps = Pick<NextStepProps, 'connecting' | 'onConnect'>;

// Its own component: it unmounts when the account connects, and the
// hand-off reads focus in that unmount.
function ConnectAction({ connecting, onConnect }: ConnectActionProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  useHandoffSource(buttonRef);
  return (
    <button
      ref={buttonRef}
      type='button'
      className='primaryButton'
      // Busy: aria-disabled rather than disabled, so focus stays on it.
      aria-disabled={connecting || undefined}
      onClick={() => {
        if (!connecting) void onConnect();
      }}
    >
      {connecting && <span className='spinner' aria-hidden='true' />}
      {connecting ? 'Connecting...' : 'Connect wallet'}
    </button>
  );
}

const COPY: Record<Exclude<NextStepProps['step'], 'switch'>, { title: string; text: string }> = {
  install: {
    title: 'Get a wallet',
    text: 'ScoreSystem is played from a browser wallet: your wallet address is your player. Install MetaMask, then reload this page.',
  },
  connect: {
    title: 'Connect your wallet',
    text: 'Your wallet address is your player. Connecting sends nothing and costs nothing.',
  },
  loading: {
    title: 'Finding your player',
    text: 'Reading your record from the chain.',
  },
  register: {
    title: 'Register to play',
    text: 'One wallet confirmation puts your address on the board. After that you can make your first guess.',
  },
};

const LOAD_FAILED_COPY = {
  title: "Couldn't read your record",
  text: "Your player record didn't load, so the next step isn't known yet. Retry, just below.",
};

// The board's console while there is something to do before the first guess:
// where the visitor is on the way in, and the one thing to do next. Exactly
// one primary action per step (none while the player's record loads).
export function NextStep({
  step,
  connecting,
  onConnect,
  walletNotice,
  network,
  registering,
  canRegister,
  registerDescription,
  onRegister,
  loadFailed = false,
}: NextStepProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const stuck = step === 'loading' && loadFailed;
  // Nothing to say while loading: the step after it takes the focus. A
  // failed read is something to say.
  useHandoffTarget(headingRef, stuck ? 'stuck' : step, step !== 'loading' || stuck);
  const copy = step === 'switch' ? undefined : stuck ? LOAD_FAILED_COPY : COPY[step];

  const current = STEP_ORDER.indexOf(RAIL_STEP[step]);

  return (
    <div className='nextStep'>
      <ol className='stepRail' aria-label='Steps to your first guess'>
        {STEP_ORDER.map((name, index) => {
          const state = index < current ? 'done' : index === current ? 'current' : 'todo';
          return (
            <li
              key={name}
              className={`stepRailItem ${state}`}
              aria-current={state === 'current' ? 'step' : undefined}
            >
              <span className='stepRailMark' aria-hidden='true'>
                {state === 'done' ? <CheckIcon size={12} /> : index + 1}
              </span>
              {RAIL_LABELS[name]}
              {state === 'done' && <span className='visuallyHidden'> (done)</span>}
            </li>
          );
        })}
      </ol>

      {step === 'switch' && network.chainId !== undefined ? (
        <NetworkBanner
          chainId={network.chainId}
          switching={network.switching}
          notice={network.notice}
          onSwitch={network.switchNetwork}
          headingRef={headingRef}
        />
      ) : (
        copy && (
          <div className='stepBody'>
            <div>
              <h2 ref={headingRef} tabIndex={-1}>
                {copy.title}
              </h2>
              <p className='stepText'>{copy.text}</p>
            </div>

            {step === 'install' && (
              <a
                className='primaryButton'
                href={WALLET_DOWNLOAD_URL}
                target='_blank'
                rel='noopener noreferrer'
              >
                Install MetaMask
                <span className='visuallyHidden'> (opens in a new tab)</span>
              </a>
            )}
            {step === 'connect' && <ConnectAction connecting={connecting} onConnect={onConnect} />}
            {step === 'register' && (
              <button
                type='button'
                className='primaryButton'
                aria-disabled={!canRegister || undefined}
                aria-describedby={registerDescription}
                onClick={onRegister}
              >
                {registering && <span className='spinner' aria-hidden='true' />}
                {registering ? 'Registering...' : 'Register to play'}
              </button>
            )}

            {/* Shown once per attempt (useWallet clears it on retry), so the
                live-region role announces it a single time. */}
            {(step === 'install' || step === 'connect') &&
              walletNotice &&
              (walletNotice.tone === 'error' ? (
                <p className='txError' role='alert'>
                  {walletNotice.text}
                </p>
              ) : (
                <p className='txHint' role='status'>
                  {walletNotice.text}
                </p>
              ))}
          </div>
        )
      )}
    </div>
  );
}
