import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { pendingWritesForTests } from '../blockchain/pendingWrites';
import { removeMatchMedia } from './matchMedia';

// Vitest runs without globals, so Testing Library can't register this itself.
afterEach(() => {
  cleanup();
  // Module memory that outlives a component; tests must not share it.
  pendingWritesForTests.clear();
  // Commit secrets (commitSecrets.ts) live in localStorage.
  localStorage.clear();
  // A matchMedia a test installed (test/matchMedia.ts); jsdom has none.
  removeMatchMedia();
});
