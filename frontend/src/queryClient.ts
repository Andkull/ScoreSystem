import { QueryCache, QueryClient } from "@tanstack/react-query";

// One place for how chain reads are cached, used by the app and the tests.
export function createQueryClient() {
  return new QueryClient({
    // Keep failed reads visible in the console, with the key that failed.
    queryCache: new QueryCache({
      onError: (error, query) =>
        console.error("Chain read failed", query.queryKey, error),
    }),
    defaultOptions: {
      queries: {
        // A local node either answers quickly or is down; don't keep retrying.
        retry: 1,
        // Chain state only changes through this app's own writes (which
        // refresh) and, later, live event updates (#21). Refetching on focus
        // would also fire whenever a wallet popup closes.
        refetchOnWindowFocus: false,
      },
    },
  });
}
