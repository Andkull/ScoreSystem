import type { Address } from 'viem';
import type { WalletNotice } from '../../blockchain/errors';
import { hasWallet } from '../../blockchain/viem';
import { shortenAddress } from '../../utils/format';
import { Avatar } from '../ui/Avatar';
import { WalletIcon } from '../ui/Icons';

type HeaderProps = {
  address?: Address;
  connecting: boolean;
  notice?: WalletNotice;
  // Handles its own failures (useWallet), reporting them through `notice`.
  onConnect: () => Promise<void>;
};

export function HeaderComponent({
  address,
  connecting,
  notice,
  onConnect,
}: HeaderProps) {
  const handleConnect = () => void onConnect();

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
