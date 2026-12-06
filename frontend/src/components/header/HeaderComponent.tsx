import type { Address } from 'viem';
import { chainConfig } from '../../blockchain/chainConfig';
import type { WalletNotice } from '../../blockchain/errors';
import { networkName } from '../../blockchain/network';
import { hasWallet } from '../../blockchain/viem';
import type { NetworkState } from '../../hooks/useNetwork';
import { shortenAddress } from '../../utils/format';
import { Avatar } from '../ui/Avatar';
import { WalletIcon } from '../ui/Icons';

type HeaderProps = {
  address?: Address;
  connecting: boolean;
  notice?: WalletNotice;
  // Handles its own failures (useWallet), reporting them through `notice`.
  onConnect: () => Promise<void>;
  // The wallet's network (useNetwork). Without it, the app's network is shown.
  network?: NetworkState;
};

// On a phone only the name shows; the word stays for screen readers
// (HeaderComponent.css).
const NETWORK_PREFIX = <span className='networkPillPrefix'>Network: </span>;

// Always in text, not color alone. Before the wallet answers (or without
// one) the app reads from its own chain, so that is the network in use. A
// wallet whose chain can't be read is on an unknown network, not the app's.
function networkLabel(network: NetworkState | undefined) {
  const chainId = network?.chainId;
  if (chainId === undefined) {
    return (
      <>
        {NETWORK_PREFIX}
        {network?.chainUnknown ? 'unknown' : chainConfig.chain.name}
      </>
    );
  }
  // The suffix is hidden on narrow screens (HeaderComponent.css), where the
  // wrong-network notice in the page says it in full.
  return (
    <>
      {NETWORK_PREFIX}
      {networkName(chainId)}
      {network?.wrongChain && <span className='networkPillSuffix'> (wrong network)</span>}
    </>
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
  const wrongChain = network?.wrongChain ?? false;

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
          <span className='logoTitle'>ScoreSystem</span>
        </div>

        <div className='headerActions'>
          <span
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
    </header>
  );
}
