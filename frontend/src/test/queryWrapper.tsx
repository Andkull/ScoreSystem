import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { createQueryClient } from '../queryClient';

// A fresh client per test so cached chain data never leaks between tests.
// Retries are off so a failing read settles immediately.
export function createQueryWrapper() {
  const client = createQueryClient();
  // setDefaultOptions replaces the defaults, so keep the app's and only
  // switch retries off.
  const defaults = client.getDefaultOptions();
  client.setDefaultOptions({
    ...defaults,
    queries: { ...defaults.queries, retry: false },
  });
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return { client, wrapper: Wrapper };
}
