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
    expect(screen.getByText('Connection cancelled in your wallet.')).toHaveAttribute(
      'role',
      'status',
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

  it("shows the app's network before the wallet reports one, without the green dot", () => {
    renderHeader();
    const pill = screen.getByRole('status');
    expect(pill).toHaveTextContent(`Network: ${chainConfig.chain.name}`);
    // The app's chain is what it reads from; the wallet hasn't confirmed it.
    expect(pill).not.toHaveClass('ok');
  });

  it("says the network is unknown when the wallet's chain can't be read", () => {
    renderHeader({
      network: {
        chainUnknown: true,
        wrongChain: false,
        switching: false,
        switchNetwork: vi.fn(async () => {}),
      },
    });
    const pill = screen.getByRole('status');
    expect(pill).toHaveTextContent('Network: unknown');
    expect(pill).not.toHaveClass('ok');
    expect(pill).not.toHaveClass('wrong');
  });

  it('announces the network label as status', () => {
    renderHeader();
    // "Network:" stays in the text when a phone shows the name only.
    expect(screen.getByRole('status').textContent).toBe(`Network: ${chainConfig.chain.name}`);
  });

  it("shows the wallet's network in text, marking a wrong one", () => {
    const network = {
      chainId: 1,
      chainUnknown: false,
      wrongChain: true,
      switching: false,
      switchNetwork: vi.fn(async () => {}),
    };
    renderHeader({ network });
    const pill = screen.getByRole('status');
    expect(pill).toHaveTextContent('Network: Ethereum mainnet (wrong network)');
    expect(pill).toHaveClass('wrong');
    // The notice and its Switch button are the page's (NetworkBanner).
    expect(screen.queryByRole('region', { name: 'Wrong network' })).not.toBeInTheDocument();
  });

  it('marks the network as confirmed once the wallet is on it', () => {
    renderHeader({
      network: {
        chainId: chainConfig.chainId,
        chainUnknown: false,
        wrongChain: false,
        switching: false,
        switchNetwork: vi.fn(async () => {}),
      },
    });
    // Confirmed by the wallet: the green dot.
    expect(screen.getByRole('status')).toHaveClass('ok');
  });

  it('shows the connected account', () => {
    renderHeader({ address: ACCOUNT });
    expect(screen.getByRole('button', { name: /0x7099/ })).toBeInTheDocument();
  });
});
