import { BaseError, isHex, SwitchChainError, type Chain } from "viem";
import { chainConfig } from "./chainConfig";
import { supportedChains } from "./config";
import { getWalletClient } from "./viem";

// The wallet's network, as opposed to the app's (chainConfig, the only source
// of the expected chain).

// A wallet reports chain ids as hex (eth_chainId, chainChanged). Anything
// else is ignored rather than guessed at.
export function parseChainId(value: unknown): number | undefined {
  if (typeof value !== "string" || !isHex(value) || value === "0x") return undefined;
  const id = Number.parseInt(value, 16);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

// A name for display. Only the chains the app supports are named, so the
// bundle doesn't carry viem's whole chain list for a label.
export function networkName(chainId: number): string {
  return supportedChains.find((chain) => chain.id === chainId)?.name ?? `chain ${chainId}`;
}

// What wallet_addEthereumChain gets: viem's definition with the configured
// RPC URL, so the wallet talks to the same node the app reads from.
function chainToAdd(): Chain {
  return { ...chainConfig.chain, rpcUrls: { default: { http: [chainConfig.rpcUrl] } } };
}

function isUnknownChain(error: unknown): boolean {
  return (
    error instanceof BaseError && Boolean(error.walk((e) => e instanceof SwitchChainError))
  );
}

/**
 * Asks the wallet to switch to the app's chain. If the wallet doesn't know it
 * (EIP-1193 4902), offers to add it, then switches (some wallets add without
 * switching). Throws the wallet's error, e.g. a rejected prompt.
 */
export async function switchToAppChain(): Promise<void> {
  const wallet = getWalletClient();
  try {
    await wallet.switchChain({ id: chainConfig.chainId });
  } catch (error) {
    if (!isUnknownChain(error)) throw error;
    await wallet.addChain({ chain: chainToAdd() });
    await wallet.switchChain({ id: chainConfig.chainId });
  }
}

/** The chain the wallet is on now. */
export function readWalletChainId(): Promise<number> {
  return getWalletClient().getChainId();
}
