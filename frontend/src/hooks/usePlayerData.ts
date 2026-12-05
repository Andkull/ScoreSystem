import { notifyManager, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Address } from "viem";
import { getPlayerData } from "../blockchain/contractFunctions";
import { getErrorMessage } from "../blockchain/errors";

// Every player read lives under this key, so one refresh after a write
// updates all of them (the sender and any recipient shown on screen).
const PLAYERS_KEY = ["player"] as const;

export function usePlayerData(address?: Address) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [...PLAYERS_KEY, address],
    queryFn: () => {
      // `enabled` below guarantees an address; this narrows the type.
      if (!address) throw new Error("No address to load");
      return getPlayerData(address);
    },
    enabled: Boolean(address),
  });

  return {
    player: query.data,
    error: query.error ? getErrorMessage(query.error) : undefined,
    // Resolves once fresh data has reached the components, so callers such as
    // useTransaction keep buttons pending until the screen is up to date.
    refresh: async () => {
      await queryClient.invalidateQueries({ queryKey: PLAYERS_KEY });
      // invalidateQueries resolves when the cache is fresh, but observers are
      // notified on the notify manager's next batch. Queue behind it.
      await new Promise<void>((resolve) => notifyManager.schedule(resolve));
    },
  };
}
