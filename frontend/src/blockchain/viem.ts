import { createPublicClient, createWalletClient, custom, http } from "viem";
import { anvil } from "viem/chains";
import { chainConfig } from "./chainConfig";
import { UserFacingError } from "./errors";

// Set with VITE_CHAIN_ID and VITE_RPC_URL; see src/blockchain/config.ts.
export const chain = chainConfig.chain;

export const publicClient = createPublicClient({
  chain,
  transport: http(chainConfig.rpcUrl),
  // Anvil mines instantly, so poll for receipts faster than viem's 4s
  // default there; a public RPC keeps viem's default.
  pollingInterval: chainConfig.chainId === anvil.id ? 1_000 : undefined,
});

// Read window.ethereum at call time rather than at import, so a wallet
// injected after the page loads is still picked up.
export function hasWallet() {
  return typeof window !== "undefined" && Boolean(window.ethereum);
}

export function getWalletClient() {
  if (!window.ethereum) {
    throw new UserFacingError(
      "No wallet extension detected. Please install MetaMask to connect.",
    );
  }
  return createWalletClient({
    chain,
    transport: custom(window.ethereum),
  });
}
