import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { chainConfig } from '../../blockchain/chainConfig';
import { WRONG_NETWORK_HINT_ID } from '../../hooks/writeGate';
import { NetworkBanner } from './NetworkBanner';

const APP_NAME = chainConfig.chain.name;

function renderBanner(props: Partial<Parameters<typeof NetworkBanner>[0]> = {}) {
  const onSwitch = vi.fn(async () => {});
  render(
    <NetworkBanner chainId={1} switching={false} onSwitch={onSwitch} {...props} />,
  );
  return { onSwitch };
}

describe('NetworkBanner', () => {
  it('is a labelled region that names both networks in text', () => {
    renderBanner();
    const region = screen.getByRole('region', { name: 'Wrong network' });
    expect(region).toHaveTextContent('Your wallet is on Ethereum mainnet');
    expect(region).toHaveTextContent(
      `ScoreSystem runs on ${APP_NAME} (chain ${chainConfig.chainId})`,
    );
    // The message disabled send buttons point at (aria-describedby).
    expect(document.getElementById(WRONG_NETWORK_HINT_ID)).toHaveTextContent(
      'sending is paused',
    );
  });

  it('switches when the button is pressed', async () => {
    const { onSwitch } = renderBanner();
    await userEvent.click(screen.getByRole('button', { name: `Switch to ${APP_NAME}` }));
    expect(onSwitch).toHaveBeenCalledOnce();
  });

  it('keeps the button focusable but inert while the wallet prompt is open', async () => {
    const { onSwitch } = renderBanner({ switching: true });
    const button = screen.getByRole('button', { name: /Confirm in your wallet/ });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(onSwitch).not.toHaveBeenCalled();
  });

  it('announces where to confirm while the wallet prompt is open', () => {
    renderBanner({ switching: true });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Confirm the network switch in your wallet.',
    );
  });

  it('announces nothing extra before the button is pressed', () => {
    renderBanner();
    expect(screen.queryByText('Confirm the network switch in your wallet.')).not.toBeInTheDocument();
  });

  it('shows a cancelled switch as status, with the button usable again', () => {
    renderBanner({
      notice: { tone: 'info', text: 'Network switch cancelled in your wallet.' },
    });
    expect(screen.getByText(/Network switch cancelled/)).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: `Switch to ${APP_NAME}` })).not.toHaveAttribute(
      'aria-disabled',
    );
  });

  it('shows a failed switch as an alert', () => {
    renderBanner({ notice: { tone: 'error', text: "Couldn't switch networks: boom" } });
    expect(screen.getByText("Couldn't switch networks: boom")).toHaveAttribute('role', 'alert');
  });
});

describe('NetworkBanner title', () => {
  it('is plain text above the game, read once: the alert holds only the explanation', () => {
    renderBanner();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(screen.getByText('Wrong network').tagName).toBe('P');
    const alert = screen.getAllByRole('alert')[0];
    expect(alert).toHaveTextContent('sending is paused');
    expect(alert).not.toHaveTextContent('Wrong network');
  });

  it("is the step's heading, focusable and outside the alert, inside the board", () => {
    renderBanner({ headingRef: createRef<HTMLHeadingElement>() });
    const heading = screen.getByRole('heading', { level: 2, name: 'Wrong network' });
    expect(heading).toHaveAttribute('tabindex', '-1');
    expect(screen.getAllByRole('alert')[0]).not.toContainElement(heading);
  });
});

describe('NetworkBanner as a step', () => {
  it("is the page's one primary action while it shows", () => {
    renderBanner();
    expect(screen.getByRole('button', { name: `Switch to ${APP_NAME}` })).toHaveClass(
      'primaryButton',
    );
  });
});
