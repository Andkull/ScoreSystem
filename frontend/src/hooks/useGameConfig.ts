import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getGameConfig } from "../blockchain/contractFunctions";
import { getErrorMessage, isChainUnreachable } from "../blockchain/errors";

// The contract's constants can't change without a redeploy, so they are read
// once and never considered stale. `owner` can change (two-step transfer, done
// outside the app for now); the new owner sees the admin panel after a reload.
export function useGameConfig() {
  const queryClient = useQueryClient();
  // A failed read is also logged by the shared query client (queryClient.ts).
  const query = useQuery({
    queryKey: ["gameConfig"],
    queryFn: getGameConfig,
    staleTime: Infinity,
  });

  return {
    config: query.data,
    // Every read needs this config or the same node, so the page shows this
    // as its one chain-level failure.
    error: query.isError
      ? {
          unreachable: isChainUnreachable(query.error),
          message: getErrorMessage(query.error),
        }
      : undefined,
    // TanStack keeps the error status while a retry is in flight.
    retrying: query.isError && query.isFetching,
    // Refetches every failed read on screen, not only this one: when the node
    // was down, the player data failed with it.
    retry: () =>
      queryClient.refetchQueries({
        type: "active",
        predicate: (q) => q.state.status === "error",
      }),
  };
}
