import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TransactionReceipt } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import { buyTshirt } from '../../blockchain/contractFunctions';
import { playerData } from '../../test/fixtures';
import {
  AWAITING_WALLET,
  controlledWrite,
  expectBusy,
  expectOutcomeFocused,
  REJECTED,
  TX_HASH,
  userRejection,
  WAITING,
} from '../../test/tx';
import { RewardComponent } from './RewardComponent';

vi.mock('../../blockchain/contractFunctions', () => ({
  buyTshirt: vi.fn(),
}));

const ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

function renderReward() {
  const onPurchased = vi.fn(async () => {});
  render(
    <RewardComponent
      address={ADDRESS}
      player={playerData({ score: 60n, registered: true, wonTshirt: false, lastPlayed: 0n })}
      tshirtCost={50n}
      onPurchased={onPurchased}
    />,
  );
  return { onPurchased, user: userEvent.setup() };
}

const buyButton = () => screen.getByRole('button', { name: /^claim/i });

// The pixel T-shirt: decoration (aria-hidden), so found by its own markers.
const plate = () => document.querySelector('[data-prize]') as HTMLElement;
const litTiles = () => plate().querySelectorAll('.prizeTile.on').length;
const SHIRT_TILES = 42;

describe('RewardComponent transaction lifecycle', () => {
  it('goes awaiting wallet → pending with hash → confirmed', async () => {
    const write = controlledWrite<TransactionReceipt>();
    vi.mocked(buyTshirt).mockImplementation(write.impl);
    const { onPurchased, user } = renderReward();

    await user.click(buyButton());
    expect(screen.getByRole('status')).toHaveTextContent(AWAITING_WALLET);
    expectBusy(buyButton());
    expect(buyButton()).toHaveTextContent('Claiming...');

    write.submit();
    expect(screen.getByRole('status')).toHaveTextContent(WAITING);
    expect(screen.getByText(TX_HASH)).toBeInTheDocument();
    // Sent is not claimed: the shirt doesn't turn until the chain says so.
    expect(plate()).toHaveAttribute('data-prize', 'unlocked');
    expect(plate()).not.toHaveClass('reveal');

    write.resolve({} as TransactionReceipt);
    expect(
      await screen.findByText('T-shirt claimed! 50 points spent.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('T-shirt claimed! 50 points spent.');
    expect(buyTshirt).toHaveBeenCalledExactlyOnceWith(ADDRESS, expect.any(Function));
    expect(onPurchased).toHaveBeenCalledOnce();
    expect(plate()).toHaveAttribute('data-prize', 'claimed');
    expect(plate()).toHaveClass('reveal');
  });

  it('moves focus to the outcome once the T-shirt is owned', async () => {
    vi.mocked(buyTshirt).mockResolvedValue({} as TransactionReceipt);
    const onPurchased = vi.fn(async () => {});
    const props = { address: ADDRESS, tshirtCost: 50n, onPurchased } as const;
    const { rerender } = render(
      <RewardComponent
        {...props}
        player={playerData({ score: 60n, registered: true, wonTshirt: false, lastPlayed: 0n })}
      />,
    );
    await userEvent.setup().click(buyButton());
    const success = await screen.findByText('T-shirt claimed! 50 points spent.');

    // The refreshed player owns it now, so the button goes away.
    rerender(
      <RewardComponent
        {...props}
        player={playerData({ score: 10n, registered: true, wonTshirt: true, lastPlayed: 0n })}
      />,
    );
    expectOutcomeFocused(success);
  });

  it('is claimed, with no way to claim again, when the read after the claim fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(buyTshirt).mockResolvedValue({} as TransactionReceipt);
    // The player is never refreshed: still unclaimed, still enough points.
    const onPurchased = vi.fn(async () => {
      throw new Error('read failed');
    });
    render(
      <RewardComponent
        address={ADDRESS}
        player={playerData({ score: 60n })}
        tshirtCost={50n}
        onPurchased={onPurchased}
      />,
    );

    await userEvent.setup().click(buyButton());

    expect(await screen.findByRole('heading', { name: 'T-shirt claimed' })).toBeInTheDocument();
    expect(plate()).toHaveAttribute('data-prize', 'claimed');
    expect(plate()).toHaveClass('reveal');
    expect(screen.queryByRole('button', { name: /^claim/i })).not.toBeInTheDocument();
  });

  it('does not replay the reveal for another account that already has the T-shirt', async () => {
    vi.mocked(buyTshirt).mockResolvedValue({} as TransactionReceipt);
    const props = { tshirtCost: 50n, onPurchased: async () => {} } as const;
    const { rerender } = render(
      <RewardComponent {...props} address={ADDRESS} player={playerData({ score: 60n })} />,
    );
    await userEvent.setup().click(buyButton());
    await screen.findByRole('heading', { name: 'T-shirt claimed' });
    expect(plate()).toHaveClass('reveal');

    rerender(
      <RewardComponent
        {...props}
        address='0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
        player={playerData({ score: 5n, wonTshirt: true })}
      />,
    );

    expect(plate()).toHaveAttribute('data-prize', 'claimed');
    expect(plate()).not.toHaveClass('reveal');
  });

  it('re-enables the button after a rejected wallet prompt', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(buyTshirt).mockRejectedValue(userRejection());
    const { user } = renderReward();

    await user.click(buyButton());

    expect(await screen.findByText(REJECTED)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(REJECTED);
    expect(buyButton()).toBeEnabled();
    expect(buyButton()).toHaveTextContent('Claim T-shirt');
    expect(plate()).toHaveAttribute('data-prize', 'unlocked');
    expect(plate()).not.toHaveClass('reveal');
  });
});

describe('RewardComponent button', () => {
  const render_ = (player: Parameters<typeof playerData>[0]) =>
    render(
      <RewardComponent
        address={ADDRESS}
        player={playerData(player)}
        tshirtCost={50n}
        onPurchased={async () => {}}
      />,
    );

  it('shows progress and no button below the cost', () => {
    render_({ score: 30n });
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '60');
    expect(screen.getByText('20 to go')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    // The shirt fills in step with the points: 60% of its tiles.
    expect(plate()).toHaveAttribute('data-prize', 'locked');
    expect(litTiles()).toBe(25);
  });

  it('offers the T-shirt once the points are there', () => {
    render_({ score: 50n });
    expect(buyButton()).toBeEnabled();
    expect(buyButton()).toHaveClass('primaryButton');
    expect(screen.getByRole('heading', { name: 'T-shirt unlocked' })).toBeInTheDocument();
    expect(plate()).toHaveAttribute('data-prize', 'unlocked');
    expect(litTiles()).toBe(SHIRT_TILES);
  });

  it('says the T-shirt is claimed, with no button, once it is owned', () => {
    render_({ score: 5n, wonTshirt: true });
    expect(screen.getByRole('heading', { name: 'T-shirt claimed' })).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    // A calm trophy: the claim's reveal belongs to the claim, not to a visit.
    expect(plate()).toHaveAttribute('data-prize', 'claimed');
    expect(plate()).not.toHaveClass('reveal');
  });
});
