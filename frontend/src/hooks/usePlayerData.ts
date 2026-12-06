import {
  notifyManager,
  skipToken,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { Address } from "viem";
import { getPlayerData } from "../blockchain/contractFunctions";
import { getErrorMessage } from "../blockchain/errors";
import { useHeldError } from "./useHeldError";

// Every player read lives under this key, so one refresh after a write
// updates all of them (the sender and any recipient shown on screen).
const PLAYERS_KEY = ["player"] as const;

export function usePlayerData(address?: Address) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [...PLAYERS_KEY, address],
    queryFn: address ? () => getPlayerData(address) : skipToken,
  });

  // Keeps the error (and the Retry next to it) on screen while a refetch of
  // the same address runs; see useHeldError.
  const shownError = useHeldError(query, address);

  return {
    // An error replaces the data, so the UI never acts on a stale player
    // (TanStack keeps the old data when a refetch fails).
    player: query.isError ? undefined : query.data,
    error: shownError ? getErrorMessage(shownError) : undefined,
    // Resolves once fresh data has reached the components, so callers such as
    // useTransaction keep buttons pending until the screen is up to date.
    // Rejects if a refetch failed (so useTransaction can say the page didn't
    // refresh), unless `throwOnError` is false: the profile's Retry shows a
    // failed read through `error` instead.
    refresh: async ({ throwOnError = true }: { throwOnError?: boolean } = {}) => {
      try {
        await queryClient.invalidateQueries(
          { queryKey: PLAYERS_KEY },
          { throwOnError },
        );
      } finally {
        // invalidateQueries settles when the cache is updated, but observers
        // are notified on the notify manager's next batch. Queue behind it,
        // so a failure is on screen too before this rejects. This relies on
        // TanStack's notify ordering; usePlayerData.test.ts guards it.
        await new Promise<void>((resolve) => notifyManager.schedule(resolve));
      }
    },
  };
}
