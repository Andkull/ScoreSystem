import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { BaseError, type Address } from "viem";
import { watchPlayerChanges } from "../blockchain/contractFunctions";
import { refetchPlayers } from "./usePlayerData";

// Live updates (#21): while an account is connected, watch the contract's
// events and re-read every player on screen that an event names, so points
// sent by someone else show up without a reload. A new watcher per account;
// the old one stops on a switch, a disconnect and unmount.
//
// Events emitted while no watcher runs (between accounts, or while the node
// is unreachable) aren't replayed: player reads also refresh on a slow timer
// (usePlayerData), which catches up on those and shows an outage as a failed
// read with its Retry.
export function useLiveUpdates(account?: Address) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!account) return;
    // A poll in flight when the watcher stops may still deliver; ignore it.
    let live = true;
    // viem retries every poll while the node is down: log once per outage.
    let failing = false;
    const unwatch = watchPlayerChanges(
      (players) => {
        if (!live) return;
        failing = false;
        refetchPlayers(queryClient, players).catch((error: unknown) =>
          console.error("Live update refetch failed", error),
        );
      },
      (error) => {
        if (!live || failing) return;
        failing = true;
        // Only the summary: a viem HTTP error's details include the RPC URL,
        // which could carry a provider key.
        const summary = error instanceof BaseError ? error.shortMessage : error.message;
        console.error("Live updates failed", error.name, summary);
      },
    );
    return () => {
      live = false;
      unwatch();
    };
  }, [account, queryClient]);
}
