import { useQuery } from "@tanstack/react-query";
import { getGameConfig } from "../blockchain/contractFunctions";

// The contract's constants can't change without a redeploy, so they are read
// once and never considered stale. `owner` can change (two-step transfer, done
// outside the app for now); the new owner sees the admin panel after a reload.
export function useGameConfig() {
  // A failed read is logged by the shared query client (queryClient.ts);
  // showing it in the UI is #14.
  const { data } = useQuery({
    queryKey: ["gameConfig"],
    queryFn: getGameConfig,
    staleTime: Infinity,
  });
  return data;
}
