import { QueryCache, QueryClient } from "@tanstack/react-query";

// One place for how chain reads are cached, used by the app and the tests.
export function createQueryClient() {
  return new QueryClient({
    // Keep failed reads visible in the console, as before the migration.
    queryCache: new QueryCache({ onError: (error) => console.error(error) }),
    defaultOptions: {
      queries: {
        // A local node either answers quickly or is down; don't keep retrying.
        retry: 1,
      },
    },
  });
}
