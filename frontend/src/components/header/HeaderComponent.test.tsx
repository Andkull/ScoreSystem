import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HeaderComponent } from './HeaderComponent';

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

function renderHeader(props: Partial<Parameters<typeof HeaderComponent>[0]> = {}) {
  const onConnect = vi.fn(async () => {});
  render(
    <HeaderComponent connecting={false} onConnect={onConnect} {...props} />,
  );
  return { onConnect };
}

describe('HeaderComponent', () => {
  beforeEach(() => {
    window.ethereum = {} as typeof window.ethereum;
  });

  afterEach(() => {
    delete window.ethereum;
    vi.restoreAllMocks();
  });

  it('connects when the button is pressed', async () => {
    const { onConnect } = renderHeader();
    await userEvent.click(screen.getByRole('button', { name: 'Connect Wallet' }));
    expect(onConnect).toHaveBeenCalledOnce();
  });

  it('disables the button while the wallet prompt is open', () => {
    renderHeader({ connecting: true });
    expect(screen.getByRole('button', { name: /Connecting/ })).toBeDisabled();
  });

  it('shows a calm notice as status, not as an alert', () => {
    renderHeader({
      notice: { tone: 'info', text: 'Connection cancelled in your wallet.' },
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Connection cancelled in your wallet.',
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // The button is usable again.
    expect(screen.getByRole('button', { name: 'Connect Wallet' })).toBeEnabled();
  });

  it('shows a failure as an alert', () => {
    renderHeader({
      notice: { tone: 'error', text: "Couldn't connect your wallet: boom" },
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      "Couldn't connect your wallet: boom",
    );
  });

  it('never uses a browser alert, even without a wallet', async () => {
    delete window.ethereum;
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const { onConnect } = renderHeader();

    await userEvent.click(screen.getByRole('button', { name: 'No Wallet Found' }));

    expect(alert).not.toHaveBeenCalled();
    // The hook explains the missing wallet inline.
    expect(onConnect).toHaveBeenCalledOnce();
  });

  it('shows the connected account', () => {
    renderHeader({ address: ACCOUNT });
    expect(screen.getByRole('button', { name: /0x7099/ })).toBeInTheDocument();
  });
});
