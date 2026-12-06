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
  return isChainId(id) ? id : undefined;
}

// A chain id as a number: a positive safe integer.
export function isChainId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

// Chains the app doesn't run on but a wallet often is on, by name.
const otherNames: Record<number, string> = { 1: "Ethereum mainnet" };

// A name for display. Only the chains the app supports (and a few common
// others) are named, so the bundle doesn't carry viem's whole chain list for
// a label.
export function networkName(chainId: number): string {
  return (
    supportedChains.find((chain) => chain.id === chainId)?.name ??
    otherNames[chainId] ??
    `chain ${chainId}`
  );
}

// What wallet_addEthereumChain gets: viem's definition with the configured
// RPC URL, so the wallet talks to the same node the app reads from.
function chainToAdd(): Chain {
  return { ...chainConfig.chain, rpcUrls: { default: { http: [chainConfig.rpcUrl] } } };
}

// EIP-1193 4902: the wallet doesn't know the chain.
const UNKNOWN_CHAIN = 4902;

function hasUnknownChainCode(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if ("code" in error && error.code === UNKNOWN_CHAIN) return true;
  // MetaMask wraps it: code -32603, with the 4902 in data.originalError.
  if (!("data" in error) || typeof error.data !== "object" || error.data === null) {
    return false;
  }
  const data = error.data;
  if (!("originalError" in data)) return false;
  const original = data.originalError;
  return (
    typeof original === "object" &&
    original !== null &&
    "code" in original &&
    original.code === UNKNOWN_CHAIN
  );
}

// viem maps a top-level 4902 to SwitchChainError; a wrapped one is only found
// by its code, anywhere in the cause chain.
function isUnknownChain(error: unknown): boolean {
  if (!(error instanceof BaseError)) return hasUnknownChainCode(error);
  return Boolean(
    error.walk((e) => e instanceof SwitchChainError || hasUnknownChainCode(e)),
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
