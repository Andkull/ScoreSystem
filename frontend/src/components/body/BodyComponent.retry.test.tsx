import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BaseError } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerData } from '../../blockchain/contractFunctions';
import { getGameConfig, getPlayerData } from '../../blockchain/contractFunctions';
import { playerData } from '../../test/fixtures';
import { createQueryWrapper } from '../../test/queryWrapper';
import type { ComponentProps } from 'react';
import type { NetworkState } from '../../hooks/useNetwork';
import { BodyComponent } from './BodyComponent';

// Real hooks and a real QueryClient; only the chain calls are mocked.
vi.mock('../../blockchain/contractFunctions', () => ({
  getGameConfig: vi.fn(),
  getPlayerData: vi.fn(),
  getLatestBlockNumber: vi.fn(),
  registerPlayer: vi.fn(),
  watchPlayerChanges: vi.fn(() => () => {}),
}));
// The cards have their own tests.
vi.mock('../game/GameComponent', () => ({ GameComponent: () => null }));
vi.mock('../transfer/TransferComponent', () => ({
  TransferComponent: () => null,
}));
vi.mock('../reward/RewardComponent', () => ({ RewardComponent: () => null }));
vi.mock('../admin/AdminComponent', () => ({ AdminComponent: () => null }));

const PLAYER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

// A promise the test settles by hand, to observe the in-between state.
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// The page body as App renders it for a wallet on the app's network; a test
// overrides what it is about.
const NETWORK: NetworkState = {
  chainId: 31337,
  chainUnknown: false,
  wrongChain: false,
  switching: false,
  switchNetwork: async () => {},
};

function Body(props: Partial<ComponentProps<typeof BodyComponent>>) {
  return (
    <BodyComponent
      walletInstalled
      network={NETWORK}
      connecting={false}
      onConnect={async () => {}}
      {...props}
    />
  );
}

describe('BodyComponent player Retry (real hooks)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(getGameConfig).mockResolvedValue({
      owner: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
      cooldownTime: 86_400n,
      tshirtCost: 50n,
      winReward: 7n,
      maxAdminGrant: 50n,
    });
  });

  it('stays mounted and focused through a retry that fails, then recovers', async () => {
    const secondTry = deferred<PlayerData>();
    const thirdTry = deferred<PlayerData>();
    vi.mocked(getPlayerData)
      .mockRejectedValueOnce(new BaseError('Node hiccup'))
      .mockReturnValueOnce(secondTry.promise)
      .mockReturnValueOnce(thirdTry.promise);
    const { wrapper } = createQueryWrapper();
    render(<Body address={PLAYER} />, { wrapper });

    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }));

    // Mid-retry: error and button stay, focus stays on the button.
    const busy = await screen.findByRole('button', { name: /Retrying/ });
    expect(busy).toHaveFocus();
    expect(screen.getByText(/Could not load player data/)).toBeInTheDocument();

    await act(async () => {
      secondTry.reject(new BaseError('Node hiccup'));
    });
    const again = await screen.findByRole('button', { name: 'Retry' });
    expect(again).toHaveFocus();
    expect(screen.getByRole('main')).not.toHaveFocus();

    await userEvent.click(again);
    await act(async () => {
      thirdTry.resolve(playerData({ score: 7n }));
    });

    await waitFor(() =>
      expect(screen.queryByText(/Could not load player data/)).not.toBeInTheDocument(),
    );
    // Once the retry has settled, focus goes to the page, not <body>.
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus());
  });
});
