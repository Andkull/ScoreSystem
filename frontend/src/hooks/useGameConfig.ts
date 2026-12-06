import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useHeldError } from "./useHeldError";
import { getGameConfig } from "../blockchain/contractFunctions";
import { getErrorMessage, isChainUnreachable } from "../blockchain/errors";

const CONFIG_KEY = ["gameConfig"] as const;

// The contract's constants can't change without a redeploy, so they are read
// once and never considered stale. `owner` can change (two-step transfer, done
// outside the app for now); the new owner sees the admin panel after a reload.
export function useGameConfig() {
  const queryClient = useQueryClient();
  // A failed read is also logged by the shared query client (queryClient.ts).
  const query = useQuery({
    queryKey: CONFIG_KEY,
    queryFn: getGameConfig,
    staleTime: Infinity,
  });

  // Keeps the failure on screen while a retry runs (see useHeldError).
  const shownError = useHeldError(query, CONFIG_KEY);

  return {
    config: query.data,
    // Every read needs this config or the same node, so the page shows this
    // as its one chain-level failure.
    error: shownError
      ? {
          unreachable: isChainUnreachable(shownError),
          message: getErrorMessage(shownError),
          // Goes up with each failed attempt, so the page can announce a
          // retry that failed again.
          attempt: query.errorUpdateCount,
        }
      : undefined,
    retrying: shownError !== null && query.isFetching,
    // Always refetches the config, even mid-fetch (the client's own retry),
    // so a click never matches nothing. Also every other failed read on
    // screen: when the node was down, the player data failed with it.
    retry: async () => {
      await Promise.all([
        queryClient.refetchQueries({ queryKey: CONFIG_KEY }),
        queryClient.refetchQueries({
          type: "active",
          predicate: (q) =>
            q.state.status === "error" && q.queryKey[0] !== CONFIG_KEY[0],
        }),
      ]);
    },
  };
}
