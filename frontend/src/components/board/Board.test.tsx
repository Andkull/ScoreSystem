import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Board, IdleTiles } from './Board';

function renderBoard(words: readonly [string, string] = ['PLAY', 'TODAY']) {
  return render(
    <Board title='Play today' words={words} label='Daily game' aside={<span>Ready</span>} tiles={<IdleTiles />}>
      <p>console</p>
    </Board>,
  );
}

describe('Board', () => {
  it("is the page's heading, named by its title and not letter by letter", () => {
    renderBoard();
    expect(screen.getByRole('heading', { level: 1, name: 'Play today' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Play today' })).toBeInTheDocument();
  });

  it('always shows two words of five flaps, hidden from screen readers', () => {
    const { container } = renderBoard(['no', 'toolongword']);
    const words = container.querySelectorAll('.flapWord');
    expect(words).toHaveLength(2);
    for (const word of words) {
      expect(word).toHaveAttribute('aria-hidden', 'true');
      expect(word.querySelectorAll('.flap')).toHaveLength(5);
    }
    expect(words[0].textContent).toBe('NO   ');
    expect(words[1].textContent).toBe('TOOLO');
    expect(words[0].querySelectorAll('.flap.blank')).toHaveLength(3);
  });

  it('renders its slots and adds no live region of its own', () => {
    renderBoard();
    expect(screen.getByText('Daily game')).toBeInTheDocument();
    expect(screen.getByText('Ready')).toBeInTheDocument();
    expect(screen.getByText('console')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    // The still tiles are a picture, not controls.
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
