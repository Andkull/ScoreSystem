import { defineChain, getAddress, isAddress, type Address, type Chain } from 'viem';
import { anvil, sepolia } from 'viem/chains';

// Pure parsing, with no import.meta: vite.config.ts imports this file to
// validate the settings at build time. The app's instance is in chainConfig.ts.

// The VITE_* variables that say which deployment the app talks to.
export type ChainEnv = {
  VITE_CHAIN_ID?: string;
  VITE_RPC_URL?: string;
  VITE_CONTRACT_ADDRESS?: string;
};

export type ChainConfig = Readonly<{
  chainId: number;
  rpcUrl: string;
  contractAddress: Address;
  chain: Chain;
}>;

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const MAINNET_CHAIN_ID = 1;

// Mainnet is left out on purpose and rejected in parseChainId: this app only
// targets a local chain or a testnet.
const knownChains: readonly Chain[] = [anvil, sepolia];

function parseChainId(value: string | undefined): Parsed<number> {
  // Digits only: Number() alone would accept '1e3', ' 1' or '0x1'.
  const chainId = value !== undefined && /^\d+$/.test(value) ? Number(value) : NaN;
  if (chainId === MAINNET_CHAIN_ID) {
    return {
      ok: false,
      error: 'VITE_CHAIN_ID 1 is Ethereum mainnet, which this app does not support',
    };
  }
  if (Number.isSafeInteger(chainId) && chainId > 0) {
    return { ok: true, value: chainId };
  }
  return {
    ok: false,
    error: `VITE_CHAIN_ID must be a positive integer, got ${JSON.stringify(value)}`,
  };
}

function parseRpcUrl(value: string | undefined): Parsed<string> {
  const fail = (reason: string): Parsed<string> => ({
    ok: false,
    error: `VITE_RPC_URL ${reason}, got ${JSON.stringify(value)}`,
  });

  // URL() would trim surrounding whitespace, but viem gets the raw string.
  if (value === undefined || value !== value.trim() || !URL.canParse(value)) {
    return fail('must be an http(s) URL');
  }
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return fail('must be an http(s) URL');
  }
  // Every VITE_* value is bundled into the public app.
  if (url.username !== '' || url.password !== '') {
    return fail('must not contain a username or password (it ships in the public bundle)');
  }
  return { ok: true, value };
}

function parseContractAddress(value: string | undefined): Parsed<Address> {
  // isAddress rejects a mixed-case address whose checksum is wrong, which
  // catches most typos. An all-lowercase address has no checksum to check.
  if (value !== undefined && isAddress(value)) {
    return { ok: true, value: getAddress(value) };
  }
  return {
    ok: false,
    error: `VITE_CONTRACT_ADDRESS must be a 0x-prefixed 20-byte address (if mixed-case, with a valid checksum), got ${JSON.stringify(value)}`,
  };
}

function chainFor(chainId: number, rpcUrl: string): Chain {
  // A known chain keeps viem's public RPC URLs in chain.rpcUrls. The clients
  // in viem.ts use config.rpcUrl, so read that, not chain.rpcUrls.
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
 * Fills unset values (missing or empty) from `defaults`, but only when the
 * chain is the defaults' chain: a local RPC URL and contract address mean
 * nothing on another chain, so any other chain must set all three itself.
 */
export function resolveChainEnv(env: ChainEnv, defaults?: Required<ChainEnv>): ChainEnv {
  const set = (value: string | undefined) => (value === '' ? undefined : value);
  const resolved: ChainEnv = {
    VITE_CHAIN_ID: set(env.VITE_CHAIN_ID),
    VITE_RPC_URL: set(env.VITE_RPC_URL),
    VITE_CONTRACT_ADDRESS: set(env.VITE_CONTRACT_ADDRESS),
  };
  const chainId = resolved.VITE_CHAIN_ID ?? defaults?.VITE_CHAIN_ID;
  if (defaults === undefined || chainId !== defaults.VITE_CHAIN_ID) {
    return resolved;
  }
  return {
    VITE_CHAIN_ID: chainId,
    VITE_RPC_URL: resolved.VITE_RPC_URL ?? defaults.VITE_RPC_URL,
    VITE_CONTRACT_ADDRESS: resolved.VITE_CONTRACT_ADDRESS ?? defaults.VITE_CONTRACT_ADDRESS,
  };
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

  return Object.freeze({
    chainId: chainId.value,
    rpcUrl: rpcUrl.value,
    contractAddress: contractAddress.value,
    chain: chainFor(chainId.value, rpcUrl.value),
  });
}
