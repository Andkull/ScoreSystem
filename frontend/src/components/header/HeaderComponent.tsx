import { useLayoutEffect, useRef } from 'react';
import type { Address } from 'viem';
import { chainConfig } from '../../blockchain/chainConfig';
import type { WalletNotice } from '../../blockchain/errors';
import { networkName } from '../../blockchain/network';
import { hasWallet } from '../../blockchain/viem';
import type { NetworkState } from '../../hooks/useNetwork';
import { shortenAddress } from '../../utils/format';
import { Avatar } from '../ui/Avatar';
import { WalletIcon } from '../ui/Icons';
import { NetworkBanner } from './NetworkBanner';

type HeaderProps = {
  address?: Address;
  connecting: boolean;
  notice?: WalletNotice;
  // Handles its own failures (useWallet), reporting them through `notice`.
  onConnect: () => Promise<void>;
  // The wallet's network (useNetwork). Without it, the app's network is shown.
  network?: NetworkState;
};

// Always in text, not color alone. Before the wallet answers (or without
// one) the app reads from its own chain, so that is the network in use. A
// wallet whose chain can't be read is on an unknown network, not the app's.
function networkLabel(network: NetworkState | undefined) {
  const chainId = network?.chainId;
  if (chainId === undefined) {
    return network?.chainUnknown ? 'Network: unknown' : `Network: ${chainConfig.chain.name}`;
  }
  // The suffix is hidden on narrow screens (HeaderComponent.css), where the banner below
  // says it in full; the pill would otherwise wrap the header onto more rows.
  return network?.wrongChain ? (
    <>
      Network: {networkName(chainId)}
      <span className='networkPillSuffix'> (wrong network)</span>
    </>
  ) : (
    `Network: ${networkName(chainId)}`
  );
}

export function HeaderComponent({
  address,
  connecting,
  notice,
  onConnect,
  network,
}: HeaderProps) {
  const handleConnect = () => void onConnect();
  const pillRef = useRef<HTMLSpanElement>(null);
  // Set by the banner if its Switch button had focus as it went away.
  const switchFocusRef = useRef(false);

  // After a successful switch the banner (and its focused Switch button)
  // goes away: put focus on the network label, which now names the right
  // network, rather than letting it drop to the page. Not when the user
  // switched in the wallet while focus was elsewhere, or nowhere.
  const wrongChain = network?.wrongChain ?? false;
  useLayoutEffect(() => {
    if (wrongChain || !switchFocusRef.current) return;
    switchFocusRef.current = false;
    const active = document.activeElement;
    if (!active || active === document.body) pillRef.current?.focus();
  }, [wrongChain]);

  // Green only once the wallet confirms the app's chain.
  const pillState = wrongChain
    ? ' wrong'
    : network?.chainId === chainConfig.chainId
      ? ' ok'
      : '';

  return (
    <header className='header'>
      <div className='headerInner'>
        <div className='logo'>
          <div className='logoMark'>S</div>
          <div>
            <span className='logoTitle'>ScoreSystem</span>
            <span className='logoSubtitle'>On-chain daily game</span>
          </div>
        </div>

        <div className='headerActions'>
          <span
            ref={pillRef}
            tabIndex={-1}
            role='status'
            className={`networkPill${pillState}`}
            title={`This app runs on ${chainConfig.chain.name} (chain ${chainConfig.chainId})`}
          >
            <span className='networkDot' aria-hidden='true' />
            {networkLabel(network)}
          </span>

          {address ? (
            <button
              className='walletButton connected'
              onClick={handleConnect}
              disabled={connecting}
              title={address}
            >
              <Avatar address={address} size={22} />
              <span className='walletAddress'>{shortenAddress(address)}</span>
            </button>
          ) : (
            <button
              className={`walletButton ${hasWallet() ? '' : 'noWallet'}`}
              onClick={handleConnect}
              disabled={connecting}
            >
              {connecting ? (
                <span className='spinner' aria-hidden='true' />
              ) : (
                <WalletIcon size={16} />
              )}
              {connecting
                ? 'Connecting...'
                : hasWallet()
                  ? 'Connect Wallet'
                  : 'No Wallet Found'}
            </button>
          )}
        </div>
      </div>

      {/* Shown once per attempt (useWallet clears it on retry), so the
          live-region role announces it a single time. */}
      {notice && (
        <div className='headerNotice'>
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

      {network?.wrongChain && network.chainId !== undefined && (
        <NetworkBanner
          chainId={network.chainId}
          switching={network.switching}
          notice={network.notice}
          onSwitch={network.switchNetwork}
          switchFocusRef={switchFocusRef}
        />
      )}
    </header>
  );
}
