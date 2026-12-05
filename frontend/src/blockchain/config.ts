import { defineChain, isAddress, type Address, type Chain } from 'viem';
import { anvil, mainnet, sepolia } from 'viem/chains';

// The VITE_* variables that say which deployment the app talks to.
// vite.config.ts fills in Anvil defaults for any that are unset.
export type ChainEnv = {
  VITE_CHAIN_ID?: string;
  VITE_RPC_URL?: string;
  VITE_CONTRACT_ADDRESS?: string;
};

export type ChainConfig = {
  chainId: number;
  rpcUrl: string;
  contractAddress: Address;
  chain: Chain;
};

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const knownChains: readonly Chain[] = [anvil, sepolia, mainnet];

function parseChainId(value: string | undefined): Parsed<number> {
  // Digits only: Number() alone would accept '1e3', ' 1' or '0x1'.
  const chainId = value !== undefined && /^\d+$/.test(value) ? Number(value) : NaN;
  if (Number.isSafeInteger(chainId) && chainId > 0) {
    return { ok: true, value: chainId };
  }
  return {
    ok: false,
    error: `VITE_CHAIN_ID must be a positive integer, got ${JSON.stringify(value)}`,
  };
}

function parseRpcUrl(value: string | undefined): Parsed<string> {
  const protocol =
    value !== undefined && URL.canParse(value) ? new URL(value).protocol : '';
  if (value !== undefined && (protocol === 'http:' || protocol === 'https:')) {
    return { ok: true, value };
  }
  return {
    ok: false,
    error: `VITE_RPC_URL must be an http(s) URL, got ${JSON.stringify(value)}`,
  };
}

function parseContractAddress(value: string | undefined): Parsed<Address> {
  // isAddress also rejects a mixed-case address whose checksum is wrong,
  // which catches most typos.
  if (value !== undefined && isAddress(value)) {
    return { ok: true, value };
  }
  return {
    ok: false,
    error: `VITE_CONTRACT_ADDRESS must be a 0x-prefixed 20-byte address with a valid checksum, got ${JSON.stringify(value)}`,
  };
}

function chainFor(chainId: number, rpcUrl: string): Chain {
  return (
    knownChains.find((chain) => chain.id === chainId) ??
    defineChain({
      id: chainId,
      name: `Chain ${chainId}`,
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrls: { default: { http: [rpcUrl] } },
    })
  );
}

/**
 * Validates the deployment settings, throwing one error that lists every
 * problem so a bad .env is fixed in one go.
 */
export function parseChainConfig(env: ChainEnv): ChainConfig {
  const chainId = parseChainId(env.VITE_CHAIN_ID);
  const rpcUrl = parseRpcUrl(env.VITE_RPC_URL);
  const contractAddress = parseContractAddress(env.VITE_CONTRACT_ADDRESS);

  if (!chainId.ok || !rpcUrl.ok || !contractAddress.ok) {
    const problems = [chainId, rpcUrl, contractAddress].flatMap((result) =>
      result.ok ? [] : [result.error],
    );
    throw new Error(`Invalid chain config:\n- ${problems.join('\n- ')}`);
  }

  return {
    chainId: chainId.value,
    rpcUrl: rpcUrl.value,
    contractAddress: contractAddress.value,
    chain: chainFor(chainId.value, rpcUrl.value),
  };
}

// Validated once, when the app first imports it.
export const chainConfig = parseChainConfig(import.meta.env);
