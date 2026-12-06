import { useRef, type Ref } from 'react';
import { chainConfig } from '../../blockchain/chainConfig';
import type { WalletNotice } from '../../blockchain/errors';
import { networkName } from '../../blockchain/network';
import { WRONG_NETWORK_HINT_ID } from '../../hooks/writeGate';
import { useHandoffSource } from './stepFocus';

type NetworkBannerProps = {
  // The wallet's chain, which isn't the app's.
  chainId: number;
  switching: boolean;
  notice?: WalletNotice;
  // Handles its own failures (useNetwork), reporting them through `notice`.
  onSwitch: () => Promise<void>;
  // Given by the switch step, inside the board: the title is then that
  // step's heading and takes focus when the step before hands over
  // (stepFocus). Without it this is the notice above the game, and the title
  // is plain text: a heading there would come before the page's h1.
  headingRef?: Ref<HTMLHeadingElement>;
};

// Shown while the wallet is on another chain: sending is paused (the write
// gate) until the user switches. Reading still works, from the app's RPC.
// The page has one of these at a time: the switch step for a new player, or
// a notice above the game for a registered one. Its button is the only
// Switch on the page, and the one primary action while it shows.
export function NetworkBanner({
  chainId,
  switching,
  notice,
  onSwitch,
  headingRef,
}: NetworkBannerProps) {
  const appName = chainConfig.chain.name;
  const buttonRef = useRef<HTMLButtonElement>(null);
  // After a successful switch this goes away with its focused button.
  useHandoffSource(buttonRef);

  return (
    <section className='networkBanner' aria-labelledby='networkBanner-title'>
      <div>
        {/* Outside the alert: a title that takes focus is read then, and
            would be read a second time as part of the alert. */}
        {headingRef ? (
          <h2
            id='networkBanner-title'
            className='networkBannerTitle'
            tabIndex={-1}
            ref={headingRef}
          >
            Wrong network
          </h2>
        ) : (
          <p id='networkBanner-title' className='networkBannerTitle signTitle'>
            Wrong network
          </p>
        )}
        <div role='alert'>
          <p id={WRONG_NETWORK_HINT_ID}>
            Your wallet is on {networkName(chainId)}. ScoreSystem runs on {appName} (chain{' '}
            {chainConfig.chainId}), so sending is paused until you switch.
          </p>
        </div>
      </div>
      {/* aria-disabled rather than disabled while the wallet prompt is
          open, so keyboard focus stays on the button. */}
      <button
        ref={buttonRef}
        type='button'
        className='primaryButton'
        aria-disabled={switching || undefined}
        onClick={() => {
          if (!switching) void onSwitch();
        }}
      >
        {switching && <span className='spinner' aria-hidden='true' />}
        {switching ? 'Confirm in your wallet...' : `Switch to ${appName}`}
      </button>
      {/* The button's new label isn't announced while it has focus. The
          region stays mounted so screen readers announce the text when it
          appears (a region inserted with its text is often skipped). */}
      <p className='visuallyHidden' role='status'>
        {switching ? 'Confirm the network switch in your wallet.' : ''}
      </p>

      {/* Shown once per attempt (useNetwork clears it on retry). */}
      {notice &&
        (notice.tone === 'error' ? (
          <p className='txError' role='alert'>
            {notice.text}
          </p>
        ) : (
          <p className='txHint' role='status'>
            {notice.text}
          </p>
        ))}
    </section>
  );
}
