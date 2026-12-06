import { getAddress, isAddress, type Address, type Chain } from 'viem';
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

// An allowlist: this app only targets a local chain or a testnet, and any
// other chain may hold real value. Add a testnet here to support it.
export const supportedChains: readonly Chain[] = [anvil, sepolia];
const supportedIds = supportedChains.map((chain) => chain.id).join(', ');

function parseChainId(value: string | undefined): Parsed<number> {
  // Digits only, no leading zero: Number() alone would accept '1e3', ' 1',
  // '0x1' or '031337', and '031337' would not match the Anvil defaults.
  const chainId = value !== undefined && /^[1-9]\d*$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(chainId)) {
    return {
      ok: false,
      error: `VITE_CHAIN_ID must be a positive integer, got ${JSON.stringify(value)}`,
    };
  }
  if (!supportedChains.some((chain) => chain.id === chainId)) {
    return {
      ok: false,
      error: `VITE_CHAIN_ID ${chainId} is not supported; use one of ${supportedIds} (a local chain or a testnet)`,
    };
  }
  return { ok: true, value: chainId };
}

function parseRpcUrl(value: string | undefined): Parsed<string> {
  // Never echo the value itself: a rejected URL may carry a password or an
  // API key, and build logs can be public. Protocol and host are enough.
  const url = value !== undefined && URL.canParse(value) ? new URL(value) : undefined;
  const shown =
    value === undefined
      ? 'nothing'
      : url !== undefined
        ? `a URL for ${url.protocol}//${url.host}`
        : 'a value that is not a URL';
  const fail = (reason: string): Parsed<string> => ({
    ok: false,
    error: `VITE_RPC_URL ${reason}, got ${shown}`,
  });

  if (value === undefined || url === undefined) {
    return fail('must be an http(s) URL');
  }
  // URL() would trim surrounding whitespace, but viem gets the raw string.
  if (value !== value.trim()) {
    return fail('has leading or trailing whitespace');
  }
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

function chainFor(chainId: number): Chain {
  // parseChainId only lets supported chains through. chain.rpcUrls keeps
  // viem's public RPC URLs; the clients in viem.ts use config.rpcUrl instead.
  const chain = supportedChains.find((candidate) => candidate.id === chainId);
  if (chain === undefined) {
    throw new Error(`No chain definition for chain id ${chainId}`);
  }
  return chain;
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

/** The Vite mode of `npm run build:local` (package.json; a test keeps them in step). */
export const LOCAL_BUILD_MODE = 'anvil';

/**
 * What vite.config.ts validates and injects, by command and mode:
 * - dev server: `loaded`, with unset values from `defaults` on their chain;
 * - build: `loaded` as is, unless it names the defaults' chain, so a build
 *   never ships the defaults by accident;
 * - mode `anvil` (`npm run build:local`, or any command run with that mode):
 *   exactly `defaults`, ignoring any env file, so it always builds for the
 *   local chain.
 *
 * `defaults` is not validated here: vite.config.ts passes every result,
 * defaults included, through parseChainConfig before using it.
 */
export function selectChainEnv(
  vite: { command: 'build' | 'serve'; mode: string },
  loaded: ChainEnv,
  defaults: Required<ChainEnv>,
): ChainEnv {
  if (vite.mode === LOCAL_BUILD_MODE) {
    return { ...defaults };
  }
  const useDefaults =
    vite.command !== 'build' || loaded.VITE_CHAIN_ID === defaults.VITE_CHAIN_ID;
  return resolveChainEnv(loaded, useDefaults ? defaults : undefined);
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
    chain: chainFor(chainId.value),
  });
}
