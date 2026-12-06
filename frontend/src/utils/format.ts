import type { Hex } from "viem";

// Works for any 0x value: addresses and transaction hashes.
export function shortenAddress(address: Hex) {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}
