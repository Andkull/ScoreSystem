import { fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useRef, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import {
  StepFocusContext,
  useHandoffSource,
  useHandoffTarget,
  useStepFocusFlag,
} from './stepFocus';

function Provider({ children }: { children: ReactNode }) {
  const flag = useStepFocusFlag();
  return <StepFocusContext value={flag}>{children}</StepFocusContext>;
}

function Action({ autoFocus = false }: { autoFocus?: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  useHandoffSource(ref);
  return (
    <button ref={ref} autoFocus={autoFocus}>
      Do it
    </button>
  );
}

function Heading({ step, ready = true }: { step: string; ready?: boolean }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useHandoffTarget(ref, step, ready);
  return (
    <h2 ref={ref} tabIndex={-1}>
      {step}
    </h2>
  );
}

// `action` shows the step's button; without it the next step's heading shows
// alone. `waiting` is the step with nothing to say yet.
function Steps({ action, waiting = false }: { action: boolean; waiting?: boolean }) {
  return (
    <Provider>
      <input aria-label='Elsewhere' />
      {action ? <Action /> : <Heading step='next' ready={!waiting} />}
    </Provider>
  );
}

const heading = () => screen.getByRole('heading', { name: 'next' });

describe('step focus hand-off', () => {
  it('gives the next heading the focus its action had as it went away', () => {
    const { rerender } = render(<Steps action />);
    screen.getByRole('button', { name: 'Do it' }).focus();
    rerender(<Steps action={false} />);
    expect(heading()).toHaveFocus();
  });

  it('leaves focus alone when the action did not have it', () => {
    const { rerender } = render(<Steps action />);
    rerender(<Steps action={false} />);
    expect(heading()).not.toHaveFocus();
    expect(document.body).toHaveFocus();
  });

  it('leaves focus where the user put it', () => {
    const { rerender } = render(<Steps action />);
    screen.getByLabelText('Elsewhere').focus();
    rerender(<Steps action={false} />);
    expect(screen.getByLabelText('Elsewhere')).toHaveFocus();
  });

  it('waits through a step with nothing to say', () => {
    const { rerender } = render(<Steps action />);
    screen.getByRole('button', { name: 'Do it' }).focus();
    rerender(<Steps action={false} waiting />);
    expect(heading()).not.toHaveFocus();
    rerender(<Steps action={false} />);
    expect(heading()).toHaveFocus();
  });

  it.each([
    ['a key press', () => fireEvent.keyDown(document.body, { key: 'Tab' })],
    ['a click or tap', () => fireEvent.pointerDown(document.body)],
  ])('gives the hand-off up after %s during the wait', (_name, interact) => {
    const { rerender } = render(<Steps action />);
    screen.getByRole('button', { name: 'Do it' }).focus();
    rerender(<Steps action={false} waiting />);

    // The user has moved on: a heading that turns up later mustn't pull
    // them back.
    interact();
    rerender(<Steps action={false} />);
    expect(heading()).not.toHaveFocus();
  });

  it('hands over once: a later step change takes nothing', () => {
    const { rerender } = render(<Steps action />);
    screen.getByRole('button', { name: 'Do it' }).focus();
    rerender(<Steps action={false} />);
    (document.activeElement as HTMLElement).blur();

    rerender(<Steps action />);
    rerender(<Steps action={false} />);
    expect(heading()).not.toHaveFocus();
  });

  it("still hands over under StrictMode's double effects", () => {
    const { rerender } = render(<Steps action />, { wrapper: StrictMode });
    screen.getByRole('button', { name: 'Do it' }).focus();
    rerender(<Steps action={false} />);
    expect(heading()).toHaveFocus();
  });

  it("doesn't take StrictMode's mount-time cleanup of a focused action for it going away", () => {
    // StrictMode runs the cleanup once right after mount, while an
    // autofocused action has focus.
    const tree = (action: boolean) => (
      <Provider>{action ? <Action autoFocus /> : <Heading step='next' />}</Provider>
    );
    const { rerender } = render(tree(true), { wrapper: StrictMode });
    const button = screen.getByRole('button', { name: 'Do it' });
    expect(button).toHaveFocus();

    // Focus leaves the action without a key press or click, then the step
    // changes: nothing was handed over.
    button.blur();
    rerender(tree(false));
    expect(heading()).not.toHaveFocus();
  });
});
