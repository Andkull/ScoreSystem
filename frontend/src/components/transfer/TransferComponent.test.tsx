import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TransactionReceipt } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  findTransactionReceipt,
  transferPoints,
} from '../../blockchain/contractFunctions';
import { ReceiptUnavailableError } from '../../blockchain/txErrors';
import { useMemberLookup } from '../../hooks/useMemberLookup';
import { playerData } from '../../test/fixtures';
import {
  AWAITING_WALLET,
  controlledWrite,
  expectBusy,
  expectOutcomeFocused,
  expectSendable,
  REJECTED,
  TX_HASH,
  userRejection,
  WAITING,
} from '../../test/tx';
import { TransferComponent } from './TransferComponent';

vi.mock('../../blockchain/contractFunctions', () => ({
  transferPoints: vi.fn(),
  findTransactionReceipt: vi.fn(),
}));
vi.mock('../../hooks/useMemberLookup', () => ({
  useMemberLookup: vi.fn(),
}));

const ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const MEMBER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

function renderTransfer() {
  const onTransferred = vi.fn(async () => {});
  render(
    <TransferComponent
      address={ADDRESS}
      player={playerData({ score: 100n, registered: true, wonTshirt: false, lastPlayed: 0n })}
      onTransferred={onTransferred}
    />,
  );
  return { onTransferred, user: userEvent.setup() };
}

const sendButton = () => screen.getByRole('button', { name: /transfer/i });

describe('TransferComponent transaction lifecycle', () => {
  beforeEach(() => {
    vi.mocked(useMemberLookup).mockReturnValue({
      member: MEMBER,
      data: playerData({ score: 0n, registered: true, wonTshirt: false, lastPlayed: 0n }),
      error: undefined,
    });
  });

  it('goes awaiting wallet → pending with hash → confirmed', async () => {
    const write = controlledWrite<TransactionReceipt>();
    vi.mocked(transferPoints).mockImplementation(write.impl);
    const { onTransferred, user } = renderTransfer();

    await user.type(screen.getByLabelText('Amount'), '5');
    await user.click(sendButton());

    expect(screen.getByRole('status')).toHaveTextContent(AWAITING_WALLET);
    expectBusy(sendButton());
    expect(sendButton()).toHaveTextContent('Transferring...');

    write.submit();
    expect(screen.getByRole('status')).toHaveTextContent(WAITING);
    expect(screen.getByText(TX_HASH)).toBeInTheDocument();

    write.resolve({} as TransactionReceipt);
    expect(
      await screen.findByText('Sent 5 points to 0x3C44...93BC.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Sent 5 points to 0x3C44...93BC.');
    expect(transferPoints).toHaveBeenCalledExactlyOnceWith(
      ADDRESS,
      MEMBER,
      5n,
      expect.any(Function),
    );
    expect(onTransferred).toHaveBeenCalledExactlyOnceWith({ also: [MEMBER] });
    // The form is cleared after a confirmed transfer.
    expect(screen.getByLabelText('Amount')).toHaveValue(null);
    expectOutcomeFocused(screen.getByText('Sent 5 points to 0x3C44...93BC.'));
  });

  it('re-enables the button after a rejected wallet prompt', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(transferPoints).mockRejectedValue(userRejection());
    const { user } = renderTransfer();

    await user.type(screen.getByLabelText('Amount'), '5');
    await user.click(sendButton());

    expect(await screen.findByText(REJECTED)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(REJECTED);
    expect(sendButton()).toBeEnabled();
    expect(sendButton()).toHaveTextContent('Transfer Points');
    // The inputs are kept, so trying again is one click.
    expect(screen.getByLabelText('Amount')).toHaveValue(5);
  });

  it('dismisses the last outcome once the form is edited', async () => {
    vi.mocked(transferPoints).mockResolvedValue({} as TransactionReceipt);
    const { user } = renderTransfer();

    await user.type(screen.getByLabelText('Amount'), '5');
    await user.click(sendButton());
    expect(await screen.findByText(/Sent 5 points/)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Amount'), '1');
    expect(screen.queryByText(/Sent 5 points/)).not.toBeInTheDocument();
  });

  it('blocks a resend while the first transfer is unconfirmed, until Check again finds it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(transferPoints).mockImplementation(async (_from, _to, _amount, onSubmitted) => {
      onSubmitted?.(TX_HASH);
      throw new ReceiptUnavailableError(TX_HASH, new Error('timeout'));
    });
    const { user } = renderTransfer();

    await user.type(screen.getByLabelText('Amount'), '5');
    await user.click(sendButton());

    expect(
      await screen.findByText(/couldn't confirm the transaction yet/),
    ).toBeInTheDocument();
    expectBusy(sendButton());
    expect(sendButton()).toHaveAccessibleDescription(
      "Sending again is paused so it isn't sent twice.",
    );
    // Editing the form doesn't unblock it: the first one may still land.
    await user.type(screen.getByLabelText('Amount'), '1');
    expect(screen.getByText(/couldn't confirm the transaction yet/)).toBeInTheDocument();
    expectBusy(sendButton());
    // Enter in the form doesn't send either.
    await user.type(screen.getByLabelText('Amount'), '{Enter}');
    expect(transferPoints).toHaveBeenCalledOnce();

    vi.mocked(findTransactionReceipt).mockResolvedValue({
      status: 'success',
    } as TransactionReceipt);
    await user.click(screen.getByRole('button', { name: 'Check again' }));

    expect(
      await screen.findByText('Sent 5 points to 0x3C44...93BC.'),
    ).toBeInTheDocument();
    expect(findTransactionReceipt).toHaveBeenCalledExactlyOnceWith(TX_HASH);
    expectSendable(sendButton());
    expect(sendButton()).not.toHaveAccessibleDescription();
  });

  it('stays blocked after the card remounts for the same account', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(transferPoints).mockImplementation(async (_from, _to, _amount, onSubmitted) => {
      onSubmitted?.(TX_HASH);
      throw new ReceiptUnavailableError(TX_HASH, new Error('timeout'));
    });
    const { user } = renderTransfer();
    await user.type(screen.getByLabelText('Amount'), '5');
    await user.click(sendButton());
    expect(await screen.findByText(/couldn't confirm the transaction yet/)).toBeInTheDocument();

    // e.g. switching accounts away and back remounts every card.
    cleanup();
    renderTransfer();
    expect(screen.getByText(/couldn't confirm the transaction yet/)).toBeInTheDocument();
    expect(screen.getByText(TX_HASH)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check again' })).toBeInTheDocument();
  });

  it("Check again after a remount refreshes through the current card, not the old one", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(transferPoints).mockImplementation(async (_from, _to, _amount, onSubmitted) => {
      onSubmitted?.(TX_HASH);
      throw new ReceiptUnavailableError(TX_HASH, new Error('timeout'));
    });
    const first = renderTransfer();
    await first.user.type(screen.getByLabelText('Amount'), '5');
    await first.user.click(sendButton());
    expect(await screen.findByText(/couldn't confirm the transaction yet/)).toBeInTheDocument();

    cleanup();
    const second = renderTransfer();
    vi.mocked(findTransactionReceipt).mockResolvedValue({
      status: 'success',
    } as TransactionReceipt);
    await second.user.click(screen.getByRole('button', { name: 'Check again' }));

    // The result still comes from the sent transfer's details.
    expect(
      await screen.findByText('Sent 5 points to 0x3C44...93BC.'),
    ).toBeInTheDocument();
    // The recipient stored with the sent transfer: their refetch counts too.
    expect(second.onTransferred).toHaveBeenCalledExactlyOnceWith({ also: [MEMBER] });
    expect(first.onTransferred).not.toHaveBeenCalled();
  });
});

describe('TransferComponent while the player could not be read', () => {
  beforeEach(() => {
    vi.mocked(useMemberLookup).mockReturnValue({ member: MEMBER, data: undefined, error: undefined });
  });

  it("keeps what was typed editable and says why nothing can be sent, without inventing a balance", async () => {
    const user = userEvent.setup();
    render(<TransferComponent address={ADDRESS} player={undefined} onTransferred={async () => {}} />);

    const amount = screen.getByLabelText('Amount');
    expect(amount).toBeEnabled();
    await user.type(amount, '5');

    expect(screen.queryByText(/You only have/)).not.toBeInTheDocument();
    expect(screen.getByText(/Can't read your points right now/)).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();
  });
});
