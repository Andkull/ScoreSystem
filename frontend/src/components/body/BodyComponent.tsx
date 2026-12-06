import { useEffect, useRef, useState } from 'react';
import { isAddressEqual, type Address } from 'viem';
import { anvil } from 'viem/chains';
import { chainConfig } from '../../blockchain/chainConfig';
import { registerPlayer } from '../../blockchain/contractFunctions';
import { useGameConfig } from '../../hooks/useGameConfig';
import { useLiveUpdates } from '../../hooks/useLiveUpdates';
import { usePlayerData } from '../../hooks/usePlayerData';
import { writeKey } from '../../blockchain/pendingWrites';
import { useTransaction } from '../../hooks/useTransaction';
import { shortenAddress } from '../../utils/format';
import { AdminComponent } from '../admin/AdminComponent';
import { GameComponent } from '../game/GameComponent';
import { RewardComponent } from '../reward/RewardComponent';
import { TransferComponent } from '../transfer/TransferComponent';
import { Avatar } from '../ui/Avatar';
import { CardHeading } from '../ui/CardHeading';
import { TxStatus } from '../ui/TxStatus';
import { UserIcon } from '../ui/Icons';

type BodyProps = {
  address?: Address;
};

function formatLastPlayed(lastPlayed: bigint) {
  if (lastPlayed === 0n) return 'Never';
  return new Date(Number(lastPlayed) * 1000).toLocaleString([], {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

// Names the node so a developer knows what to start. Only the host: an RPC
// URL can carry an API key in its path or query.
function unreachableHint() {
  if (chainConfig.chainId !== anvil.id) {
    return {
      title: `Can't reach ${chainConfig.chain.name}`,
      text: 'Check your connection, then retry.',
    };
  }
  // Validated at build time, but rendering must never throw over a hint.
  let host: string | undefined;
  try {
    host = new URL(chainConfig.rpcUrl).host;
  } catch {
    // Keep the generic wording.
  }
  return {
    title: "Can't reach the local chain",
    text: (
      <>
        {/* The host is machine text, so it is set in the mono face. */}
        {host ? <>Nothing answered at <code>{host}</code>.</> : 'Nothing answered.'}{' '}
        Start Anvil (or check it's still running), then retry.
      </>
    ),
  };
}

type RetryButtonProps = {
  busy: boolean;
  onRetry: () => void;
};

// aria-disabled rather than disabled while busy, so keyboard focus stays on
// the button instead of dropping to the page.
function RetryButton({ busy, onRetry }: RetryButtonProps) {
  return (
    <button
      type='button'
      className='secondaryButton'
      aria-disabled={busy || undefined}
      onClick={() => {
        if (!busy) onRetry();
      }}
    >
      {busy && <span className='spinner' aria-hidden='true' />}
      {busy ? 'Retrying...' : 'Retry'}
    </button>
  );
}

type ChainAlertProps = {
  error: { unreachable: boolean; message: string; attempt: number };
  retrying: boolean;
  onRetry: () => void;
};

// Without the game config the admin panel and some numbers can't render, so
// say why instead of leaving them out silently.
function ChainAlert({ error, retrying, onRetry }: ChainAlertProps) {
  const { title, text } = error.unreachable
    ? unreachableHint()
    : { title: "Couldn't load the game settings", text: error.message };
  return (
    <section className='card chainAlert' aria-labelledby='chainAlert-title'>
      {/* Keyed on the attempt: a retry that fails again mounts a new alert,
          which screen readers announce again. */}
      <div role='alert' key={error.attempt}>
        <h2 id='chainAlert-title'>{title}</h2>
        <p className='txError'>{text}</p>
      </div>
      <RetryButton busy={retrying} onRetry={onRetry} />
    </section>
  );
}

export function BodyComponent({ address }: BodyProps) {
  const {
    config,
    error: configError,
    retrying,
    retry,
  } = useGameConfig();
  const { player, error: playerError, refresh, latestBlock } = usePlayerData(address);
  // Changes made by others (points received, a lookup's score) show without
  // a reload. This component is keyed by account, so the watcher is replaced
  // on every switch.
  useLiveUpdates(address);
  const registerTx = useTransaction(writeKey(address, 'register'));
  const [playerRetrying, setPlayerRetrying] = useState(false);

  // After a successful retry its button disappears with the error, and focus
  // would fall to <body>; put it on the page content instead.
  const mainRef = useRef<HTMLElement>(null);
  const retried = useRef(false);
  // The error stays on screen while a retry runs (useHeldError), so the
  // retry is over once nothing is busy.
  const failing = Boolean(configError || playerError);
  const busy = retrying || playerRetrying;
  useEffect(() => {
    if (busy || !retried.current) return;
    retried.current = false;
    // Failed again: focus is still on the Retry button; a later recovery by
    // other means mustn't move it.
    if (failing) return;
    const active = document.activeElement;
    if (active === null || active === document.body) mainRef.current?.focus();
  }, [failing, busy]);

  function handleRetry() {
    retried.current = true;
    void retry();
  }

  async function handlePlayerRetry() {
    retried.current = true;
    setPlayerRetrying(true);
    try {
      await refresh({ throwOnError: false });
    } catch (error) {
      // A failed read shows through playerError; this catches anything else.
      console.error('Player data retry failed', error);
    } finally {
      setPlayerRetrying(false);
    }
  }

  const score = player?.score ?? 0n;
  const registered = player?.registered ?? false;
  const tshirtClaimed = player?.wonTshirt ?? false;
  const isAdmin = Boolean(
    address && config && isAddressEqual(address, config.owner),
  );

  const status = !address
    ? { text: 'Not connected', tone: 'neutral' }
    : !player
      ? { text: 'Loading', tone: 'neutral' }
      : registered
        ? { text: 'Registered', tone: 'success' }
        : { text: 'Not registered', tone: 'warning' };

  async function handleRegister() {
    // Busy: the button is aria-disabled (not disabled) so it keeps focus.
    if (!registerTx.canRun) return;
    await registerTx.run((tx) => registerPlayer(address, tx.onSubmitted), refresh);
  }

  return (
    <main className='main' ref={mainRef} tabIndex={-1}>
      {configError && (
        <ChainAlert
          error={configError}
          retrying={retrying}
          onRetry={handleRetry}
        />
      )}

      <section className='hero'>
        <div className='heroCopy'>
          <p className='eyebrow'>
            <span className='eyebrowDot' aria-hidden='true' />
            On-chain daily game
          </p>
          <h1>
            Guess. Earn. Redeem.
          </h1>
          <p className='heroText'>
            Guess the number once a day to earn points, send points to other
            members, and redeem {config?.tshirtCost.toString() ?? 'them'} for
            an exclusive T-shirt.
          </p>
        </div>

        <div className='scoreCard'>
          <span className='scoreLabel'>Your score</span>
          <strong>{address && player ? score.toString() : '—'}</strong>
          <small>{address ? 'points' : 'Connect a wallet to play'}</small>
        </div>
      </section>

      <section className='dashboard'>
        <GameComponent
          address={address}
          player={player}
          cooldownTime={config?.cooldownTime}
          winReward={config?.winReward}
          latestBlock={latestBlock}
          onPlayed={refresh}
        />

        <div className='card profileCard'>
          <CardHeading
            icon={<UserIcon />}
            label='PLAYER'
            title='Your Profile'
            aside={
              <span className={`statusPill ${status.tone}`}>{status.text}</span>
            }
          />

          {address ? (
            <div className='identity'>
              <Avatar address={address} size={44} />
              <div>
                <strong title={address}>{shortenAddress(address)}</strong>
                <span>{isAdmin ? 'Contract admin' : 'Connected wallet'}</span>
              </div>
            </div>
          ) : (
            <p className='txHint'>Connect your wallet to see your profile.</p>
          )}

          <dl className='profileInfo'>
            <div>
              <dt>Score</dt>
              <dd>{score.toString()} points</dd>
            </div>
            <div>
              <dt>T-shirt</dt>
              <dd>{tshirtClaimed ? 'Claimed' : 'Not claimed'}</dd>
            </div>
            <div>
              <dt>Last played</dt>
              <dd>{player ? formatLastPlayed(player.lastPlayed) : '—'}</dd>
            </div>
          </dl>

          {address && player && !registered && (
            <button
              className='primaryButton fullWidth'
              aria-disabled={!registerTx.canRun || undefined}
              aria-describedby={registerTx.sendDescription}
              onClick={handleRegister}
            >
              {registerTx.pending && <span className='spinner' aria-hidden='true' />}
              {registerTx.pending ? 'Registering...' : 'Register to play'}
            </button>
          )}

          <TxStatus
            state={registerTx.status}
            onCheckAgain={() => void registerTx.checkAgain({ onSettled: () => refresh() })}
            checking={registerTx.checking}
            pausedHintId={registerTx.pausedHintId}
            success="You're registered. Pick a number to play."
          />
          {playerError && (
            <>
              <p className='txError'>Could not load player data: {playerError}</p>
              {/* Nothing refetches a failed read by itself (no polling or
                  refetch on focus). With the config failing too, the
                  page-level Retry above covers this read. */}
              {!configError && (
                <div className='retryRow'>
                  <RetryButton
                    busy={playerRetrying}
                    onRetry={() => void handlePlayerRetry()}
                  />
                </div>
              )}
            </>
          )}
        </div>

        <TransferComponent
          address={address}
          player={player}
          onTransferred={refresh}
        />

        <RewardComponent
          address={address}
          player={player}
          tshirtCost={config?.tshirtCost}
          onPurchased={refresh}
        />

        {isAdmin && config && (
          <AdminComponent
            account={address}
            onGiven={refresh}
            maxGrant={config.maxAdminGrant}
          />
        )}
      </section>
    </main>
  );
}
