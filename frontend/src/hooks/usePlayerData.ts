import {
  notifyManager,
  skipToken,
  type Query,
  type QueryClient,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { Address } from "viem";
import { getLatestBlockNumber, getPlayerData } from "../blockchain/contractFunctions";
import { getErrorMessage } from "../blockchain/errors";
import { useHeldError } from "./useHeldError";

// Every player read lives under this key, so one refresh after a write
// updates all of them (the sender and any recipient shown on screen).
// The key's second element is the player's address as the caller passed it.
const PLAYERS_KEY = ["player"] as const;

// The chain's latest block, for the reveal window countdown (#18). Read only
// while the player has a commit waiting to be revealed, and polled then: the
// window is counted in blocks, which pass without any write from this app.
const BLOCK_KEY = ["blockNumber"] as const;
const BLOCK_POLL_MS = 12_000;

export type RefreshOptions = {
  // False: never reject (the profile's Retry shows a failed read through
  // `error` instead).
  throwOnError?: boolean;
  // Other players the write changed (a transfer's recipient, an admin
  // grant's member), whose failed refetch also counts.
  also?: readonly Address[];
};

// Re-reads the given players where they're cached (on screen), for live
// updates. Never rejects: a failed read shows where that player is.
export async function refetchPlayers(
  queryClient: QueryClient,
  players: readonly Address[],
) {
  const wanted = new Set(players.map((a) => a.toLowerCase()));
  const predicate = (query: Query) => {
    const [key, player] = query.queryKey;
    return (
      key === PLAYERS_KEY[0] &&
      typeof player === "string" &&
      wanted.has(player.toLowerCase())
    );
  };
  // Never cancel a read in flight: a steady stream of events (anyone can
  // name any player) would otherwise keep restarting it, and it may be the
  // read a write's refresh is waiting on. It may predate this event's block,
  // though, so read once more after it. useLiveUpdates.test.ts guards this.
  const wasFetching = queryClient.isFetching({ predicate }) > 0;
  await queryClient.invalidateQueries({ predicate }, { cancelRefetch: false });
  if (wasFetching) {
    await queryClient.invalidateQueries({ predicate }, { cancelRefetch: false });
  }
}

// Live updates miss events emitted while no watcher runs (an account switch,
// the node unreachable); this slow re-read catches up on them, and turns an
// outage into a failed read the page shows with its Retry.
const PLAYER_BACKSTOP_MS = 30_000;

export function usePlayerData(address?: Address) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [...PLAYERS_KEY, address],
    queryFn: address ? () => getPlayerData(address) : skipToken,
    refetchInterval: PLAYER_BACKSTOP_MS,
    // Also in a hidden tab, so the page is never more than one interval
    // behind when it's shown again (refetch on focus is off app-wide).
    refetchIntervalInBackground: true,
  });

  const commitPending =
    address !== undefined &&
    !query.isError &&
    query.data !== undefined &&
    query.data.commitBlock !== 0n;
  const blockQuery = useQuery({
    queryKey: BLOCK_KEY,
    queryFn: commitPending ? getLatestBlockNumber : skipToken,
    // Nothing to count down once the contract says the window passed.
    refetchInterval: commitPending && !query.data.commitExpired ? BLOCK_POLL_MS : false,
  });

  // Keeps the error (and the Retry next to it) on screen while a refetch of
  // the same address runs; see useHeldError.
  const shownError = useHeldError(query, address);

  return {
    // An error replaces the data, so the UI never acts on a stale player
    // (TanStack keeps the old data when a refetch fails).
    player: query.isError ? undefined : query.data,
    error: shownError ? getErrorMessage(shownError) : undefined,
    // Undefined until read, and without a pending commit. Only a countdown:
    // the contract decides what can still be revealed.
    // A failed poll leaves the old number behind (TanStack keeps it), which
    // would freeze the count: unknown instead.
    latestBlock: commitPending && !blockQuery.isError ? blockQuery.data : undefined,
    // Refetches every player on screen. Resolves once fresh data has reached
    // the components, so callers such as useTransaction keep buttons pending
    // until the screen is up to date. Rejects if this player's refetch, or
    // one in `also`, failed (so useTransaction can say the page didn't
    // refresh); another player's failure shows only where that player is.
    refresh: async ({ throwOnError = true, also = [] }: RefreshOptions = {}) => {
      const watched = [address, ...also]
        .filter((a): a is Address => a !== undefined)
        .map((a) => a.toLowerCase());
      const watchedQueries = () =>
        queryClient
          .getQueryCache()
          .findAll({ queryKey: PLAYERS_KEY })
          .filter((q) => {
            const player = q.queryKey[1];
            return typeof player === "string" && watched.includes(player.toLowerCase());
          });
      // A failure counts only if it came from this refresh.
      const errorsBefore = new Map(
        watchedQueries().map((q) => [q.queryHash, q.state.errorUpdateCount]),
      );
      try {
        // The block number too, started but not awaited: it is only a
        // countdown, so a slow read mustn't hold the write's lock, and its
        // failure never counts (the client logs it).
        void queryClient.invalidateQueries({ queryKey: BLOCK_KEY });
        await queryClient.invalidateQueries({ queryKey: PLAYERS_KEY });
      } finally {
        // invalidateQueries settles when the cache is updated, but observers
        // are notified on the notify manager's next batch. Queue behind it,
        // so a failure is on screen too before this rejects. This relies on
        // TanStack's notify ordering; usePlayerData.test.ts guards it.
        await new Promise<void>((resolve) => notifyManager.schedule(resolve));
      }
      if (!throwOnError) return;
      const failed = watchedQueries().find(
        (q) =>
          q.state.status === "error" &&
          q.state.errorUpdateCount > (errorsBefore.get(q.queryHash) ?? 0),
      );
      if (failed) throw failed.state.error;
    },
  };
}
