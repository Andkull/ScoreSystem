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

// A short form to read, the full hash in the DOM (copy, assistive tech) once,
// not again in a title, and both outside the live regions so they aren't
// read out on change.
function expectHashShown() {
  const full = screen.getByText(HASH);
  const code = full.closest('code');
  expect(code).not.toHaveAttribute('title');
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
    expect(polite).toHaveTextContent('Confirm the transaction in your wallet.');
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
    // Neutral, not error red: nothing went wrong.
    expect(screen.getByText('Transaction rejected in wallet.')).not.toHaveClass('txError');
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

  it("warns on an unreadable result when the page couldn't refresh either", () => {
    const { polite } = renderStatus({
      phase: 'unreadable',
      hash: HASH,
      message: "You played, but the result couldn't be read. Check your score.",
      refreshFailed: true,
    });
    expect(polite).toHaveTextContent(
      "The page couldn't refresh either. Reload to see the latest data.",
    );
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

    it('stays focusable and shows it is busy while checking', async () => {
      const onCheckAgain = vi.fn();
      render(<TxStatus state={UNCONFIRMED} onCheckAgain={onCheckAgain} checking />);
      const button = screen.getByRole('button', { name: 'Checking...' });
      expect(button).toBeEnabled();
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveAttribute('aria-busy', 'true');
      expect(button.querySelector('.spinner')).not.toBeNull();

      await userEvent.click(button);
      expect(onCheckAgain).not.toHaveBeenCalled();
    });

    it('keeps focus on the button during the check, then moves it to the status', () => {
      const { container, rerender } = render(
        <TxStatus state={UNCONFIRMED} onCheckAgain={vi.fn()} />,
      );
      const button = screen.getByRole('button', { name: 'Check again' });
      button.focus();

      rerender(<TxStatus state={UNCONFIRMED} onCheckAgain={vi.fn()} checking />);
      expect(button).toHaveFocus();

      rerender(
        <TxStatus
          state={{ phase: 'confirmed', hash: HASH, result: undefined }}
          onCheckAgain={vi.fn()}
        />,
      );
      const box = container.firstElementChild;
      expect(box).toHaveAttribute('tabindex', '-1');
      expect(box).toHaveFocus();
    });

    it("doesn't take focus from elsewhere when the check resolves", () => {
      const { rerender } = render(
        <>
          <input aria-label='Amount' />
          <TxStatus state={UNCONFIRMED} onCheckAgain={vi.fn()} />
        </>,
      );
      const input = screen.getByLabelText('Amount');
      input.focus();
      rerender(
        <>
          <input aria-label='Amount' />
          <TxStatus state={{ phase: 'failed', hash: HASH, message: REVERTED }} />
        </>,
      );
      expect(input).toHaveFocus();
    });

    it('says what to do when it is still not confirmed, including the way out', () => {
      render(
        <TxStatus state={{ ...UNCONFIRMED, failedChecks: 1 }} onCheckAgain={vi.fn()} />,
      );
      expect(screen.getByRole('status')).toHaveTextContent(
        'Still not confirmed. Check your wallet, then Check again. If your wallet shows it was cancelled or dropped, reload the page to send again.',
      );
    });

    it("doesn't pull focus later, after the user moved away from the outcome", () => {
      // A new element each time, so React really renders again.
      const view = () => (
        <>
          <input aria-label='Amount' />
          <TxStatus state={{ phase: 'failed', hash: HASH, message: REVERTED }} />
        </>
      );
      const { container, rerender } = render(
        <>
          <input aria-label='Amount' />
          <TxStatus state={UNCONFIRMED} onCheckAgain={vi.fn()} />
        </>,
      );
      const input = screen.getByLabelText('Amount');
      input.focus();
      rerender(view());
      expect(input).toHaveFocus();

      // The user clicks blank page space; then an unrelated render (e.g. a
      // countdown tick) happens.
      input.blur();
      rerender(view());
      expect(container.querySelector('.txStatus')).not.toHaveFocus();
      expect(document.body).toHaveFocus();
    });

    // The card disables or removes its send button only once the refresh
    // after the write lands, however long that takes.
    it('takes focus when the focused send button is disabled later', () => {
      const view = (phase: 'pending' | 'confirmed', disabled: boolean) => (
        <>
          <button disabled={disabled}>Send</button>
          <TxStatus
            state={
              phase === 'pending'
                ? { phase, hash: HASH }
                : { phase, hash: HASH, result: undefined }
            }
          />
        </>
      );
      const { container, rerender } = render(view('pending', false));
      const send = screen.getByRole('button', { name: 'Send' });
      send.focus();

      rerender(view('confirmed', false));
      expect(send).toHaveFocus();
      rerender(view('confirmed', false));
      expect(send).toHaveFocus();

      rerender(view('confirmed', true));
      expect(container.querySelector('.txStatus')).toHaveFocus();
    });

    it("doesn't take focus when the button is disabled after the user moved on", () => {
      const view = (phase: 'pending' | 'confirmed', disabled: boolean) => (
        <>
          <button disabled={disabled}>Send</button>
          <input aria-label='Note' />
          <TxStatus
            state={
              phase === 'pending'
                ? { phase, hash: HASH }
                : { phase, hash: HASH, result: undefined }
            }
          />
        </>
      );
      const { rerender } = render(view('pending', false));
      screen.getByRole('button', { name: 'Send' }).focus();
      rerender(view('confirmed', false));

      const note = screen.getByLabelText('Note');
      note.focus();
      rerender(view('confirmed', false));
      rerender(view('confirmed', true));
      expect(note).toHaveFocus();
    });

    it('takes focus when the focused send button is removed later', () => {
      const view = (phase: 'pending' | 'confirmed', button: boolean) => (
        <>
          {button && <button>Register</button>}
          <TxStatus
            state={
              phase === 'pending'
                ? { phase, hash: HASH }
                : { phase, hash: HASH, result: undefined }
            }
          />
        </>
      );
      const { container, rerender } = render(view('pending', true));
      screen.getByRole('button', { name: 'Register' }).focus();

      rerender(view('confirmed', true));
      rerender(view('confirmed', false));
      expect(container.querySelector('.txStatus')).toHaveFocus();
    });

    it('re-announces each failed check with a fresh line', () => {
      const { rerender } = render(
        <TxStatus state={{ ...UNCONFIRMED, failedChecks: 1 }} onCheckAgain={vi.fn()} />,
      );
      const first = screen.getByText(/^Still not confirmed/);
      rerender(
        <TxStatus state={{ ...UNCONFIRMED, failedChecks: 2 }} onCheckAgain={vi.fn()} />,
      );
      const second = screen.getByText(/^Still not confirmed/);
      expect(second).not.toBe(first);
      expect(first).not.toBeInTheDocument();
    });

    it('gives the paused hint the id the send button points to', () => {
      render(<TxStatus state={UNCONFIRMED} pausedHintId='transfer-paused' />);
      expect(document.getElementById('transfer-paused')).toHaveTextContent(
        "Sending again is paused so it isn't sent twice.",
      );
    });
  });

  // A card's send button disappears or is disabled once a write succeeds
  // (registered, owned, form cleared): focus would drop to the page.
  describe('focus when a write settles', () => {
    const PENDING: TxState<unknown> = { phase: 'pending', hash: HASH };
    const CONFIRMED: TxState<unknown> = { phase: 'confirmed', hash: HASH, result: undefined };

    function box(container: HTMLElement) {
      return container.querySelector('.txStatus');
    }

    it('moves focus to the outcome when the focused button went away', () => {
      // Keyed, so the status keeps its node when the button is removed.
      const { container, rerender } = render(
        <>
          <button key='send' type='button'>
            Send
          </button>
          <TxStatus key='status' state={PENDING} />
        </>,
      );
      screen.getByRole('button', { name: 'Send' }).focus();
      rerender(
        <>
          <TxStatus key='status' state={CONFIRMED} />
        </>,
      );
      expect(box(container)).toHaveFocus();
    });

    it('moves focus to the outcome when the focused button became disabled', () => {
      const { container, rerender } = render(
        <>
          <button type='button'>Send</button>
          <TxStatus state={PENDING} />
        </>,
      );
      screen.getByRole('button', { name: 'Send' }).focus();
      rerender(
        <>
          <button type='button'>Send</button>
          <TxStatus state={CONFIRMED} />
        </>,
      );
      // Disabled after the outcome shows, as cards do once their run returns.
      rerender(
        <>
          <button type='button' disabled>
            Send
          </button>
          <TxStatus state={CONFIRMED} />
        </>,
      );
      expect(box(container)).toHaveFocus();
    });

    it('leaves focus on a button that is still usable', () => {
      const { rerender } = render(
        <>
          <button type='button'>Send</button>
          <TxStatus state={PENDING} />
        </>,
      );
      const send = screen.getByRole('button', { name: 'Send' });
      send.focus();
      rerender(
        <>
          <button type='button'>Send</button>
          <TxStatus state={{ phase: 'rejected', message: 'Transaction rejected in wallet.' }} />
        </>,
      );
      expect(send).toHaveFocus();
    });

    it("doesn't take focus for an outcome that was already shown when it mounted", () => {
      const { container } = render(<TxStatus state={CONFIRMED} />);
      expect(box(container)).not.toHaveFocus();
    });
  });
});
