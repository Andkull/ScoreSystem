import { render, screen } from '@testing-library/react';
import type { Hash } from 'viem';
import { describe, expect, it } from 'vitest';
import type { TxState } from '../../hooks/useTransaction';
import { TxStatus } from './TxStatus';

const HASH: Hash = `0x1234${'0'.repeat(56)}abcd`;

function renderStatus(state: TxState<unknown>, success?: string) {
  const { container } = render(<TxStatus state={state} success={success} />);
  const polite = container.querySelector('[aria-live="polite"]');
  const assertive = container.querySelector('[aria-live="assertive"]');
  if (!polite || !assertive) throw new Error('live regions missing');
  return { polite, assertive };
}

describe('TxStatus', () => {
  it('keeps both live regions mounted, and empty, when idle', () => {
    // Regions must exist before their content changes to be announced.
    const { polite, assertive } = renderStatus({ phase: 'idle' });
    expect(polite).toBeEmptyDOMElement();
    expect(assertive).toBeEmptyDOMElement();
  });

  it('asks to confirm in the wallet, politely', () => {
    const { polite, assertive } = renderStatus({ phase: 'wallet' });
    expect(polite).toHaveTextContent('Confirm the transaction in your wallet...');
    expect(assertive).toBeEmptyDOMElement();
  });

  it('shows the sent transaction hash while waiting, politely', () => {
    const { polite, assertive } = renderStatus({ phase: 'pending', hash: HASH });
    expect(polite).toHaveTextContent('Waiting for confirmation...');
    expect(polite).toHaveTextContent('Transaction 0x1234...abcd');
    expect(screen.getByTitle(HASH)).toBeInTheDocument();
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

  it('announces a failure assertively, with the hash when it was sent', () => {
    const { polite, assertive } = renderStatus({
      phase: 'failed',
      hash: HASH,
      message: 'Transaction reverted',
    });
    expect(assertive).toHaveTextContent('Transaction reverted');
    expect(assertive).toHaveTextContent('Transaction 0x1234...abcd');
    expect(polite).toBeEmptyDOMElement();
  });

  it('announces a failure before sending assertively, without a hash', () => {
    const { assertive } = renderStatus({
      phase: 'failed',
      message: 'Register in your profile first.',
    });
    expect(assertive).toHaveTextContent('Register in your profile first.');
    expect(assertive).not.toHaveTextContent('Transaction 0x');
  });

  it('announces a rejected prompt assertively', () => {
    const { polite, assertive } = renderStatus({
      phase: 'rejected',
      message: 'Transaction rejected in wallet.',
    });
    expect(assertive).toHaveTextContent('Transaction rejected in wallet.');
    expect(polite).toBeEmptyDOMElement();
  });
});
