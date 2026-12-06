import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TransactionReceipt } from 'viem';
import { adminGivePoints } from '../../blockchain/contractFunctions';
import { useMemberLookup } from '../../hooks/useMemberLookup';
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
import { AdminComponent } from './AdminComponent';

vi.mock('../../blockchain/contractFunctions', () => ({
  adminGivePoints: vi.fn(),
}));
vi.mock('../../hooks/useMemberLookup', () => ({
  useMemberLookup: vi.fn(),
}));

const ADMIN = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const MEMBER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

function renderAdmin(maxGrant: bigint) {
  const onGiven = vi.fn(async () => {});
  render(<AdminComponent account={ADMIN} onGiven={onGiven} maxGrant={maxGrant} />);
  return { onGiven, user: userEvent.setup() };
}

const amountInput = () => screen.getByLabelText('Amount');
const giveButton = () => screen.getByRole('button', { name: 'Give Points' });

describe('AdminComponent', () => {
  beforeEach(() => {
    vi.mocked(useMemberLookup).mockReturnValue({
      member: MEMBER,
      data: { score: 0n, registered: true, wonTshirt: false, lastPlayed: 0n },
      error: undefined,
    });
    vi.mocked(adminGivePoints).mockResolvedValue({} as never);
  });

  it('tells the admin the per-award limit up front', () => {
    renderAdmin(50n);
    expect(screen.getByText(/up to 50 points at a time/i)).toBeInTheDocument();
    expect(amountInput()).toHaveAttribute('max', '50');
  });

  it('blocks an amount above the limit before it reaches the wallet', async () => {
    const { user } = renderAdmin(50n);

    await user.type(amountInput(), '51');

    // The error is tied to the field, so a screen reader user hears why the
    // button is disabled when they reach the field. It is not a live region:
    // it changes on every keystroke and would interrupt typing.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(amountInput()).toHaveAttribute('aria-invalid', 'true');
    expect(amountInput()).toHaveAccessibleDescription(
      'You can award at most 50 points at a time.',
    );
    expect(giveButton()).toBeDisabled();
    expect(adminGivePoints).not.toHaveBeenCalled();
  });

  it('clears the error and re-enables the button once the amount is fixed', async () => {
    const { user } = renderAdmin(50n);

    await user.type(amountInput(), '51');
    expect(giveButton()).toBeDisabled();
    await user.clear(amountInput());
    await user.type(amountInput(), '50');

    expect(
      screen.queryByText('You can award at most 50 points at a time.'),
    ).not.toBeInTheDocument();
    expect(amountInput()).not.toHaveAttribute('aria-invalid', 'true');
    expect(amountInput()).not.toHaveAttribute('aria-describedby');
    expect(giveButton()).toBeEnabled();
  });

  it('still asks for a whole number when the amount is 0', async () => {
    const { user } = renderAdmin(50n);

    await user.type(amountInput(), '0');

    expect(amountInput()).toHaveAccessibleDescription(
      'Enter a whole number of points greater than 0.',
    );
    expect(giveButton()).toBeDisabled();
  });

  it('ties the member error to the address field', () => {
    vi.mocked(useMemberLookup).mockReturnValue({
      member: undefined,
      data: undefined,
      error: "This address isn't a registered member.",
    });
    renderAdmin(50n);

    const memberInput = screen.getByLabelText('Member address');
    expect(memberInput).toHaveAttribute('aria-invalid', 'true');
    expect(memberInput).toHaveAccessibleDescription(
      "This address isn't a registered member.",
    );
    // Not a live region: the lookup error changes as the address is typed.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('tells a screen reader user when the address is a registered member', () => {
    renderAdmin(50n);
    expect(screen.getByLabelText('Member address')).toHaveAccessibleDescription(
      'Registered member, 0 points',
    );
  });

  it('sends an award of exactly the limit', async () => {
    const { user, onGiven } = renderAdmin(50n);

    await user.type(amountInput(), '50');
    expect(giveButton()).toBeEnabled();
    await user.click(giveButton());

    expect(adminGivePoints).toHaveBeenCalledExactlyOnceWith(
      ADMIN,
      MEMBER,
      50n,
      expect.any(Function),
    );
    expect(onGiven).toHaveBeenCalledExactlyOnceWith({ also: [MEMBER] });
    expect(
      await screen.findByText(/Gave 50 points to/),
    ).toBeInTheDocument();
  });

  describe('transaction lifecycle', () => {
    it('goes awaiting wallet → pending with hash → confirmed', async () => {
      const write = controlledWrite<TransactionReceipt>();
      vi.mocked(adminGivePoints).mockImplementation(write.impl);
      const { user } = renderAdmin(50n);

      await user.type(amountInput(), '10');
      await user.click(giveButton());
      expect(screen.getByRole('status')).toHaveTextContent(AWAITING_WALLET);
      expectBusy(screen.getByRole('button', { name: /giving/i }));

      write.submit();
      expect(screen.getByRole('status')).toHaveTextContent(WAITING);
      expect(screen.getByText(TX_HASH)).toBeInTheDocument();

      write.resolve({} as TransactionReceipt);
      expect(
        await screen.findByText('Gave 10 points to 0x3C44...93BC.'),
      ).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('Gave 10 points to 0x3C44...93BC.');
      expectOutcomeFocused(screen.getByText('Gave 10 points to 0x3C44...93BC.'));
    });

    it('re-enables the button after a rejected wallet prompt', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.mocked(adminGivePoints).mockRejectedValue(userRejection());
      const { user } = renderAdmin(50n);

      await user.type(amountInput(), '10');
      await user.click(giveButton());

      expect(await screen.findByText(REJECTED)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(REJECTED);
      expectSendable(giveButton());
      expect(amountInput()).toHaveValue(10);
    });
  });
});
