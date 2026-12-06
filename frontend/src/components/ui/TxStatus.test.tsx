import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Hash } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import type { TxState } from '../../hooks/useTransaction';
import { TxStatus } from './TxStatus';

const HASH: Hash = `0x1234${'0'.repeat(56)}abcd`;

function regions(container: HTMLElement) {
  const polite = screen.getByRole('status');
  const assertive = container.querySelector('[aria-live="assertive"]');
  if (!assertive) throw new Error('assertive live region missing');
  return { polite, assertive };
}

function renderStatus(state: TxState<unknown>, success?: string) {
  const { container } = render(<TxStatus state={state} success={success} />);
  return regions(container);
}

const REVERTED = 'The transaction failed on-chain, so nothing changed.';

// A short form to read, the full hash in the DOM (title, copy, assistive
// tech), and both outside the live regions so they aren't read out on change.
function expectHashShown() {
  const full = screen.getByText(HASH);
  const code = full.closest('code');
  expect(code).toHaveAttribute('title', HASH);
  expect(code).toHaveTextContent('0x1234...abcd');
  expect(code?.closest('[aria-live]')).toBeNull();
}

describe('TxStatus', () => {
  it('keeps both live regions mounted, and empty, when idle', () => {
    // Regions must exist before their content changes to be announced.
    const { polite, assertive } = renderStatus({ phase: 'idle' });
    expect(polite).toHaveAttribute('aria-live', 'polite');
    expect(polite).toBeEmptyDOMElement();
    expect(assertive).toBeEmptyDOMElement();
  });

  it('asks to confirm in the wallet, politely', () => {
    const { polite, assertive } = renderStatus({ phase: 'wallet' });
    expect(polite).toHaveTextContent('Confirm the transaction in your wallet...');
    expect(assertive).toBeEmptyDOMElement();
  });

  it('waits politely and shows the full hash outside the announcement', () => {
    const { polite, assertive } = renderStatus({ phase: 'pending', hash: HASH });
    expect(polite).toHaveTextContent('Waiting for confirmation...');
    expect(polite).not.toHaveTextContent(HASH);
    expectHashShown();
    expect(assertive).toBeEmptyDOMElement();
  });

  it('announces a confirmation politely, with a default message', () => {
    const { polite, assertive } = renderStatus({
      phase: 'confirmed',
      hash: HASH,
      result: undefined,
    });
    expect(polite).toHaveTextContent('Transaction confirmed.');
    expect(assertive).toBeEmptyDOMElement();
  });

  it("uses the card's own success message when given", () => {
    const { polite } = renderStatus(
      { phase: 'confirmed', result: undefined },
      'Sent 5 points.',
    );
    expect(polite).toHaveTextContent('Sent 5 points.');
    expect(polite).not.toHaveTextContent('Transaction confirmed.');
  });

  it("says when a confirmed write's refresh failed", () => {
    const { polite } = renderStatus(
      { phase: 'confirmed', result: undefined, refreshFailed: true },
      'Sent 5 points.',
    );
    expect(polite).toHaveTextContent('Sent 5 points.');
    expect(polite).toHaveTextContent(
      "Confirmed, but the page couldn't refresh. Reload to see the latest data.",
    );
  });

  it('announces a failure assertively, with the hash when it was sent', () => {
    const { polite, assertive } = renderStatus({
      phase: 'failed',
      hash: HASH,
      message: REVERTED,
    });
    expect(assertive).toHaveTextContent(REVERTED);
    expectHashShown();
    expect(polite).toBeEmptyDOMElement();
  });

  it('announces a failure before sending assertively, without a hash', () => {
    const { assertive } = renderStatus({
      phase: 'failed',
      message: 'Register in your profile first.',
    });
    expect(assertive).toHaveTextContent('Register in your profile first.');
    expect(screen.queryByText(/^0x/)).not.toBeInTheDocument();
  });

  it('announces a rejected prompt politely: the user chose it', () => {
    const { polite, assertive } = renderStatus({
      phase: 'rejected',
      message: 'Transaction rejected in wallet.',
    });
    expect(polite).toHaveTextContent('Transaction rejected in wallet.');
    expect(assertive).toBeEmptyDOMElement();
  });

  it("explains politely, with the hash, when a receipt couldn't be fetched", () => {
    const { polite, assertive } = renderStatus({
      phase: 'unconfirmed',
      hash: HASH,
      message: "We couldn't confirm the transaction yet.",
    });
    expect(polite).toHaveTextContent("We couldn't confirm the transaction yet.");
    expectHashShown();
    expect(assertive).toBeEmptyDOMElement();
  });

  it("explains politely, with the hash, when a result couldn't be read", () => {
    const { polite, assertive } = renderStatus({
      phase: 'unreadable',
      hash: HASH,
      message: "You played, but the result couldn't be read. Check your score.",
    });
    expect(polite).toHaveTextContent("the result couldn't be read");
    expectHashShown();
    expect(assertive).toBeEmptyDOMElement();
  });

  it('keeps the same live region nodes through a whole lifecycle', () => {
    const { container, rerender } = render(
      <TxStatus state={{ phase: 'idle' }} />,
    );
    const { polite, assertive } = regions(container);

    const states: TxState<unknown>[] = [
      { phase: 'wallet' },
      { phase: 'pending', hash: HASH },
      { phase: 'confirmed', hash: HASH, result: undefined },
      { phase: 'failed', hash: HASH, message: REVERTED },
    ];
    for (const state of states) {
      rerender(<TxStatus state={state} />);
      const current = regions(container);
      expect(current.polite).toBe(polite);
      expect(current.assertive).toBe(assertive);
    }
    expect(assertive).toHaveTextContent(REVERTED);
  });

  describe('unconfirmed', () => {
    const UNCONFIRMED: TxState<unknown> = {
      phase: 'unconfirmed',
      hash: HASH,
      message: "We couldn't confirm the transaction yet.",
    };

    it('says why sending is paused and offers Check again', async () => {
      const onCheckAgain = vi.fn();
      render(<TxStatus state={UNCONFIRMED} onCheckAgain={onCheckAgain} />);

      expect(screen.getByRole('status')).toHaveTextContent(
        "Sending again is paused so it isn't sent twice.",
      );
      await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
      expect(onCheckAgain).toHaveBeenCalledOnce();
    });

    it('disables Check again while checking', () => {
      render(<TxStatus state={UNCONFIRMED} onCheckAgain={vi.fn()} checking />);
      expect(screen.getByRole('button', { name: 'Checking...' })).toBeDisabled();
    });

    it('notes politely when it is still not confirmed', () => {
      render(
        <TxStatus
          state={{ ...UNCONFIRMED, stillUnconfirmed: true }}
          onCheckAgain={vi.fn()}
        />,
      );
      expect(screen.getByRole('status')).toHaveTextContent(
        'Still not confirmed. Try again in a moment.',
      );
    });
  });
});
