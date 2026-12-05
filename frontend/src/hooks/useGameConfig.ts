import { useQuery } from "@tanstack/react-query";
import { getGameConfig } from "../blockchain/contractFunctions";

// The contract's constants can't change without a redeploy, so they are read
// once and never considered stale.
export function useGameConfig() {
  const { data } = useQuery({
    queryKey: ["gameConfig"],
    queryFn: getGameConfig,
    staleTime: Infinity,
  });
  return data;
}
