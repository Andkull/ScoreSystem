import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SceneMount } from './SceneMount';

// Its own file: React keeps the outcome of a lazy import for the life of the
// module, so a failed load can't share a file with successful ones.

vi.mock('../motion/webgl', () => ({ hasWebGL: () => true }));

vi.mock('./loadScene', () => ({
  loadScene: () => Promise.reject(new Error('Failed to fetch dynamically imported module')),
}));

describe('SceneMount when the 3D chunk fails to load', () => {
  it('shows the still, and says why in the console', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<SceneMount />);

    await waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith(
        expect.stringContaining('3D scene unavailable'),
        // The error itself, stack included, then React's component stack.
        expect.objectContaining({ message: 'Failed to fetch dynamically imported module' }),
        expect.any(String),
      ),
    );
    expect(screen.getByTestId('scene-still')).toBeInTheDocument();
  });
});
