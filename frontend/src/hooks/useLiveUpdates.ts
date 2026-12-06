import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { Address } from "viem";
import { watchPlayerChanges } from "../blockchain/contractFunctions";
import { refetchPlayers } from "./usePlayerData";

// Live updates (#21): while an account is connected, watch the contract's
// events and re-read every player on screen that an event names, so points
// sent by someone else show up without a reload. A new watcher per account;
// the old one stops on a switch, a disconnect and unmount.
export function useLiveUpdates(account?: Address) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!account) return;
    return watchPlayerChanges(
      // A failed read shows where that player is (with its Retry) and the
      // query client logs it, so nothing to handle here.
      (players) => void refetchPlayers(queryClient, players),
      // viem keeps polling after an error; the page shows the last data.
      (error) => console.error("Live updates failed", error),
    );
  }, [account, queryClient]);
}
