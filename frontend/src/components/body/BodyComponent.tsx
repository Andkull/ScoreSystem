import { useEffect, useRef, useState } from 'react';
import { isAddressEqual, zeroHash, type Address } from 'viem';
import { anvil } from 'viem/chains';
import { chainConfig } from '../../blockchain/chainConfig';
import { registerPlayer } from '../../blockchain/contractFunctions';
import type { WalletNotice } from '../../blockchain/errors';
import { useGameConfig } from '../../hooks/useGameConfig';
import { useLiveUpdates } from '../../hooks/useLiveUpdates';
import type { NetworkState } from '../../hooks/useNetwork';
import { usePlayerData } from '../../hooks/usePlayerData';
import { dismissOutcome, writeKey } from '../../blockchain/pendingWrites';
import { useTransaction } from '../../hooks/useTransaction';
import { AdminComponent } from '../admin/AdminComponent';
import { Rules, Standing } from '../bento/Bento';
import { Board, IdleTiles } from '../board/Board';
import { GameComponent } from '../game/GameComponent';
import { NetworkBanner } from '../onboarding/NetworkBanner';
import { NextStep } from '../onboarding/NextStep';
import { onboardingStep } from '../onboarding/onboardingStep';
import { RewardComponent } from '../reward/RewardComponent';
import { TransferComponent } from '../transfer/TransferComponent';
import { TxStatus } from '../ui/TxStatus';

type BodyProps = {
  address?: Address;
  // A wallet extension is in the page (hasWallet).
  walletInstalled: boolean;
  network: NetworkState;
  connecting: boolean;
  // Handles its own failures (useWallet), reporting them through the notice.
  onConnect: () => Promise<void>;
  // What the last connect attempt has to say; shown by the connect step.
  walletNotice?: WalletNotice;
};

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
        {/* Not a heading: it sits above the board, whose headline is the
            page's first (h1). */}
        <p id='chainAlert-title' className='signTitle'>
          {title}
        </p>
        <p className='txError'>{text}</p>
      </div>
      <RetryButton busy={retrying} onRetry={onRetry} />
    </section>
  );
}

export function BodyComponent({
  address,
  walletInstalled,
  network,
  connecting,
  onConnect,
  walletNotice,
}: BodyProps) {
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

  // Latched for this account (the component is keyed by it). A failed
  // background read drops `player` for a while: a player seen registered
  // keeps the game, with a guess or a result in it, instead of falling back
  // to the steps.
  const [seenRegistered, setSeenRegistered] = useState(false);
  if (player?.registered && !seenRegistered) setSeenRegistered(true);
  // Sending points appears with the first points and then stays, so it
  // doesn't vanish, with its outcome, after sending them all.
  const [hadPoints, setHadPoints] = useState(false);
  if (player && player.score > 0n && !hadPoints) setHadPoints(true);

  const step = onboardingStep({
    walletInstalled,
    address,
    wrongChain: network.wrongChain,
    player: player ?? (seenRegistered ? { registered: true } : undefined),
  });
  const playing = step === 'play';

  const isAdmin = Boolean(
    address && config && isAddressEqual(address, config.owner),
  );
  // The calm zone, under the game. Sending points isn't offered on the way
  // in, where the step's action is the only one. The owner's desk needs no
  // registration and stays through every step once the account is known to
  // be the owner: a step change (a wrong network, a failed read) must not
  // drop a half-typed grant. Its button is in the secondary skin.
  const showTransfer = playing && hadPoints;
  const adminConfig = isAdmin ? config : undefined;

  // "You're registered" belongs to the way in: once the player has a guess
  // committed or a game played, it would only talk over the game's own
  // status. A no-op when there is no settled outcome to dismiss.
  const started = Boolean(
    player && (player.commitHash !== zeroHash || player.lastPlayed > 0n),
  );
  // What registerTx.reset does, through the stable module function, so the
  // effect runs only as `started` flips.
  useEffect(() => {
    const key = writeKey(address, 'register');
    if (started && key) dismissOutcome(key);
  }, [started, address]);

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

      {/* A registered player keeps the game in view on a wrong network; a new
          one gets the same notice as the switch step, inside the board. */}
      {playing && network.wrongChain && network.chainId !== undefined && (
        <NetworkBanner
          chainId={network.chainId}
          switching={network.switching}
          notice={network.notice}
          onSwitch={network.switchNetwork}
        />
      )}

      {playing ? (
        <GameComponent
          address={address}
          player={player}
          cooldownTime={config?.cooldownTime}
          winReward={config?.winReward}
          latestBlock={latestBlock}
          onPlayed={refresh}
          handoffKey={network.wrongChain ? 'wrong-network' : 'play'}
        />
      ) : (
        <Board title='Play today' words={['PLAY', 'TODAY']} label='Daily game' tiles={<IdleTiles />}>
          <NextStep
            step={step}
            connecting={connecting}
            onConnect={onConnect}
            walletNotice={walletNotice}
            network={network}
            registering={registerTx.pending}
            canRegister={registerTx.canRun}
            registerDescription={registerTx.sendDescription}
            loadFailed={Boolean(playerError)}
            onRegister={() => void handleRegister()}
          />
        </Board>
      )}

      {/* Under the board in every step, so the register outcome (which takes
          focus as its button goes away) stays the same element when the
          steps give way to the game. */}
      <div className='boardTail'>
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

      {player?.registered ? (
        <Standing player={player}>
          <RewardComponent
            address={address}
            player={player}
            tshirtCost={config?.tshirtCost}
            onPurchased={refresh}
          />
        </Standing>
      ) : (
        <Rules config={config} />
      )}

      {(showTransfer || adminConfig) && (
        <section className='desk' aria-labelledby='desk-title'>
          <h2 id='desk-title' className='deskTitle'>
            Points desk
          </h2>
          <div className='deskCards'>
            {showTransfer && (
              <TransferComponent
                address={address}
                player={player}
                onTransferred={refresh}
              />
            )}
            {adminConfig && (
              <AdminComponent
                account={address}
                onGiven={refresh}
                maxGrant={adminConfig.maxAdminGrant}
              />
            )}
          </div>
        </section>
      )}
    </main>
  );
}
