import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chainConfig } from '../../blockchain/chainConfig';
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

  // The missing-wallet message itself comes from useWallet; the integration
  // test in useWallet.test.tsx covers it end to end.
  it('still hands a click to the hook without a wallet', async () => {
    delete window.ethereum;
    const { onConnect } = renderHeader();
    await userEvent.click(screen.getByRole('button', { name: 'No Wallet Found' }));
    expect(onConnect).toHaveBeenCalledOnce();
  });

  it("shows the app's network before the wallet reports one", () => {
    renderHeader();
    expect(screen.getByText(`Network: ${chainConfig.chain.name}`)).toBeInTheDocument();
  });

  it("shows the wallet's network in text, marking a wrong one", () => {
    const network = {
      chainId: 1,
      wrongChain: true,
      switching: false,
      switchNetwork: vi.fn(async () => {}),
    };
    renderHeader({ network });
    expect(screen.getByText('Network: chain 1 (wrong network)')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Wrong network' })).toBeInTheDocument();
  });

  it('shows no banner on the right network', () => {
    renderHeader({
      network: {
        chainId: chainConfig.chainId,
        wrongChain: false,
        switching: false,
        switchNetwork: vi.fn(async () => {}),
      },
    });
    expect(screen.getByText(`Network: ${chainConfig.chain.name}`)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Wrong network' })).not.toBeInTheDocument();
  });

  it('shows the connected account', () => {
    renderHeader({ address: ACCOUNT });
    expect(screen.getByRole('button', { name: /0x7099/ })).toBeInTheDocument();
  });
});
