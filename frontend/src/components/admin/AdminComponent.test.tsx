import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { adminGivePoints } from '../../blockchain/contractFunctions';
import { useMemberLookup } from '../../hooks/useMemberLookup';
import { AdminComponent } from './AdminComponent';

vi.mock('../../blockchain/contractFunctions', () => ({
  adminGivePoints: vi.fn(),
}));
vi.mock('../../hooks/useMemberLookup', () => ({
  useMemberLookup: vi.fn(),
}));

const MEMBER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

// `undefined` means the config hasn't loaded yet.
function renderAdmin(maxGrant: bigint | undefined) {
  const onGiven = vi.fn(async () => {});
  render(<AdminComponent onGiven={onGiven} maxGrant={maxGrant} />);
  return { onGiven, user: userEvent.setup() };
}

const amountInput = () => screen.getByLabelText('Amount');
const giveButton = () => screen.getByRole('button', { name: /give points/i });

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
    expect(screen.getByText(/up to 50 points per award/i)).toBeInTheDocument();
  });

  it('blocks an amount above the limit before it reaches the wallet', async () => {
    const { user } = renderAdmin(50n);

    await user.type(amountInput(), '51');

    expect(
      screen.getByText('You can award at most 50 points at a time.'),
    ).toBeInTheDocument();
    expect(giveButton()).toBeDisabled();
    expect(adminGivePoints).not.toHaveBeenCalled();
  });

  it('sends an award of exactly the limit', async () => {
    const { user, onGiven } = renderAdmin(50n);

    await user.type(amountInput(), '50');
    expect(giveButton()).toBeEnabled();
    await user.click(giveButton());

    expect(adminGivePoints).toHaveBeenCalledExactlyOnceWith(MEMBER, 50n);
    expect(onGiven).toHaveBeenCalledOnce();
    expect(
      await screen.findByText(/Gave 50 points to/),
    ).toBeInTheDocument();
  });

  it('leaves the limit to the contract while the config is loading', async () => {
    const { user } = renderAdmin(undefined);

    await user.type(amountInput(), '51');

    expect(screen.queryByText(/at most/)).not.toBeInTheDocument();
    expect(giveButton()).toBeEnabled();
  });
});
