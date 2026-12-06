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
};

// Shown while the wallet is on another chain: sending is paused (the write
// gate) until the user switches. Reading still works, from the app's RPC.
export function NetworkBanner({ chainId, switching, notice, onSwitch }: NetworkBannerProps) {
  const appName = chainConfig.chain.name;
  return (
    <section className='networkBanner' aria-labelledby='networkBanner-title'>
      <div className='networkBannerInner'>
        <div role='alert'>
          <h2 id='networkBanner-title'>Wrong network</h2>
          <p id={WRONG_NETWORK_HINT_ID}>
            Your wallet is on {networkName(chainId)}. ScoreSystem runs on {appName} (chain{' '}
            {chainConfig.chainId}), so sending is paused until you switch. You can still look
            around.
          </p>
        </div>
        {/* aria-disabled rather than disabled while the wallet prompt is
            open, so keyboard focus stays on the button. */}
        <button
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
