import { useState } from "react";

type QueryErrorState = {
  error: Error | null;
  isFetching: boolean;
  isSuccess: boolean;
};

// TanStack resets a query that never had data to "pending" (error cleared)
// when it refetches, so a Retry would unmount the error it sits next to.
// This returns the query's error, or the last one while a refetch of the
// same key is in flight. `key` identifies the query: a new key (e.g. another
// address) starts clean. Derived during render, not in an effect.
export function useHeldError(query: QueryErrorState, key: unknown): Error | null {
  const [held, setHeld] = useState<{ key: unknown; error: Error | null }>({
    key,
    error: null,
  });

  let current = held;
  if (!Object.is(current.key, key)) current = { key, error: null };
  if (query.error && query.error !== current.error) {
    current = { key, error: query.error };
  } else if (query.isSuccess && current.error) {
    current = { key, error: null };
  }
  if (current !== held) setHeld(current);

  return query.error ?? (query.isFetching ? current.error : null);
}
