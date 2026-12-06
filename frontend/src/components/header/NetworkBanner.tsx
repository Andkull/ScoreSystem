import { useLayoutEffect, useRef, type RefObject } from 'react';
import { chainConfig } from '../../blockchain/chainConfig';
import type { WalletNotice } from '../../blockchain/errors';
import { networkName } from '../../blockchain/network';
import { WRONG_NETWORK_HINT_ID } from '../../hooks/writeGate';

type NetworkBannerProps = {
  // The wallet's chain, which isn't the app's.
  chainId: number;
  switching: boolean;
  notice?: WalletNotice;
  // Handles its own failures (useNetwork), reporting them through `notice`.
  onSwitch: () => Promise<void>;
  // Set to true if the Switch button has focus when the banner goes away,
  // so the header can move focus on only in that case.
  switchFocusRef?: RefObject<boolean>;
};

// Shown while the wallet is on another chain: sending is paused (the write
// gate) until the user switches. Reading still works, from the app's RPC.
export function NetworkBanner({
  chainId,
  switching,
  notice,
  onSwitch,
  switchFocusRef,
}: NetworkBannerProps) {
  const appName = chainConfig.chain.name;
  const buttonRef = useRef<HTMLButtonElement>(null);

  // A layout cleanup runs while the button is still in the document, so it
  // can still see whether it had focus.
  useLayoutEffect(() => {
    const button = buttonRef.current;
    return () => {
      if (switchFocusRef && button && button === document.activeElement) {
        switchFocusRef.current = true;
      }
    };
  }, [switchFocusRef]);

  return (
    <section className='networkBanner' aria-labelledby='networkBanner-title'>
      <div className='networkBannerInner'>
        <div role='alert'>
          <h2 id='networkBanner-title'>Wrong network</h2>
          <p id={WRONG_NETWORK_HINT_ID}>
            Your wallet is on {networkName(chainId)}. ScoreSystem runs on {appName} (chain{' '}
            {chainConfig.chainId}), so sending is paused until you switch.{' '}
            <span className='networkBannerAside'>You can still look around.</span>
          </p>
        </div>
        {/* aria-disabled rather than disabled while the wallet prompt is
            open, so keyboard focus stays on the button. */}
        <button
          ref={buttonRef}
          type='button'
          className='secondaryButton networkSwitch'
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
      </div>

      {/* Shown once per attempt (useNetwork clears it on retry). */}
      {notice && (
        <div className='networkBannerNotice'>
          {notice.tone === 'error' ? (
            <p className='txError' role='alert'>
              {notice.text}
            </p>
          ) : (
            <p className='txHint' role='status'>
              {notice.text}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
