import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TransactionReceipt } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import { buyTshirt } from '../../blockchain/contractFunctions';
import {
  AWAITING_WALLET,
  controlledWrite,
  REJECTED,
  TX_HASH_TEXT,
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
      player={{ score: 60n, registered: true, wonTshirt: false, lastPlayed: 0n }}
      tshirtCost={50n}
      onPurchased={onPurchased}
    />,
  );
  return { onPurchased, user: userEvent.setup() };
}

const buyButton = () => screen.getByRole('button', { name: /buy/i });

describe('RewardComponent transaction lifecycle', () => {
  it('goes awaiting wallet → pending with hash → confirmed', async () => {
    const write = controlledWrite<TransactionReceipt>();
    vi.mocked(buyTshirt).mockImplementation(write.impl);
    const { onPurchased, user } = renderReward();

    await user.click(buyButton());
    expect(screen.getByText(AWAITING_WALLET)).toBeInTheDocument();
    expect(buyButton()).toBeDisabled();
    expect(buyButton()).toHaveTextContent('Buying...');

    write.submit();
    expect(screen.getByText(WAITING)).toBeInTheDocument();
    expect(screen.getByText(TX_HASH_TEXT)).toBeInTheDocument();

    write.resolve({} as TransactionReceipt);
    expect(
      await screen.findByText('T-shirt claimed! 50 points spent.'),
    ).toBeInTheDocument();
    expect(buyTshirt).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
    expect(onPurchased).toHaveBeenCalledOnce();
  });

  it('re-enables the button after a rejected wallet prompt', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(buyTshirt).mockRejectedValue(userRejection());
    const { user } = renderReward();

    await user.click(buyButton());

    expect(await screen.findByText(REJECTED)).toBeInTheDocument();
    expect(buyButton()).toBeEnabled();
    expect(buyButton()).toHaveTextContent('Buy T-shirt');
  });
});
