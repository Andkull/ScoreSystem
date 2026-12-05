import { anvil, sepolia } from 'viem/chains';
import { describe, expect, it } from 'vitest';
import { chainConfig } from './chainConfig';
import packageJson from '../../package.json';
import {
  LOCAL_BUILD_MODE,
  parseChainConfig,
  resolveChainEnv,
  selectChainEnv,
} from './config';

const ANVIL_FIRST_DEPLOY = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const SEPOLIA_CONTRACT = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

const validEnv = {
  VITE_CHAIN_ID: '11155111',
  VITE_RPC_URL: 'https://rpc.sepolia.example',
  VITE_CONTRACT_ADDRESS: SEPOLIA_CONTRACT,
};

const anvilDefaults = {
  VITE_CHAIN_ID: '31337',
  VITE_RPC_URL: 'http://127.0.0.1:8545',
  VITE_CONTRACT_ADDRESS: ANVIL_FIRST_DEPLOY,
};

describe('parseChainConfig', () => {
  it('accepts a valid chain id, RPC URL and address', () => {
    const config = parseChainConfig(validEnv);

    expect(config.chainId).toBe(11155111);
    expect(config.rpcUrl).toBe('https://rpc.sepolia.example');
    expect(config.contractAddress).toBe(SEPOLIA_CONTRACT);
    expect(config.chain.id).toBe(sepolia.id);
    expect(config.chain.name).toBe(sepolia.name);
  });

  it('uses viem’s definition for Anvil', () => {
    const config = parseChainConfig(anvilDefaults);

    expect(config.chain.id).toBe(anvil.id);
    expect(config.chain.name).toBe(anvil.name);
  });

  // An allowlist, not a denylist: any chain other than Anvil or Sepolia may
  // hold real value, so it is rejected (Base, Arbitrum, a custom chain...).
  it.each(['8453', '42161', '137', '424242'])('rejects the chain %s', (chainId) => {
    expect(() => parseChainConfig({ ...validEnv, VITE_CHAIN_ID: chainId })).toThrow(
      /VITE_CHAIN_ID .*31337.*11155111/,
    );
  });

  it('returns a frozen config', () => {
    const config = parseChainConfig(validEnv);

    expect(Object.isFrozen(config)).toBe(true);
  });

  it('stores an all-lowercase address in checksummed form', () => {
    const config = parseChainConfig({
      ...validEnv,
      VITE_CONTRACT_ADDRESS: SEPOLIA_CONTRACT.toLowerCase(),
    });

    expect(config.contractAddress).toBe(SEPOLIA_CONTRACT);
  });

  it.each([
    ['not hex', 'hello'],
    ['too short', '0x5FbDB2315678afecb367f032d93F642f64180a'],
    ['a bad checksum', '0x5fbDB2315678afecb367f032d93F642f64180aa3'],
    ['empty', ''],
    ['missing', undefined],
  ])('rejects an address that is %s', (_label, address) => {
    expect(() =>
      parseChainConfig({ ...validEnv, VITE_CONTRACT_ADDRESS: address }),
    ).toThrow(/VITE_CONTRACT_ADDRESS/);
  });

  it.each(['abc', '0', '-1', '1.5', '1e3', ' 1', '031337', '01', '9007199254740993', '', undefined])(
    'rejects the chain id %j',
    (chainId) => {
      expect(() =>
        parseChainConfig({ ...validEnv, VITE_CHAIN_ID: chainId }),
      ).toThrow(/VITE_CHAIN_ID/);
    },
  );

  it('rejects Ethereum mainnet', () => {
    expect(() => parseChainConfig({ ...validEnv, VITE_CHAIN_ID: '1' })).toThrow(
      /VITE_CHAIN_ID 1 is not supported/,
    );
  });

  it.each([
    'not a url',
    'ftp://rpc.example',
    'ws://127.0.0.1:8545',
    ' https://rpc.example',
    'https://rpc.example ',
    'https://user:secret@rpc.example',
    'https://user@rpc.example',
    '',
    undefined,
  ])('rejects the RPC URL %j', (rpcUrl) => {
    expect(() => parseChainConfig({ ...validEnv, VITE_RPC_URL: rpcUrl })).toThrow(
      /VITE_RPC_URL/,
    );
  });

  // A rejected URL may carry a key or a password; build logs can be public.
  it.each([
    'https://user:secret@rpc.example/v3/secret',
    'ftp://rpc.example/secret',
    'https://rpc.example/secret ',
    'not a url secret',
  ])('does not echo the rejected RPC URL %j', (rpcUrl) => {
    expect(() => parseChainConfig({ ...validEnv, VITE_RPC_URL: rpcUrl })).toThrow(
      /^(?![\s\S]*secret)[\s\S]*VITE_RPC_URL/,
    );
  });

  it.each([
    ['https://user:secret@rpc.example', /username or password[^\n]*got a URL for https:\/\/rpc\.example/],
    ['ftp://rpc.example/secret', /http\(s\) URL, got a URL for ftp:\/\/rpc\.example/],
    ['https://rpc.example ', /leading or trailing whitespace/],
    ['not a url', /http\(s\) URL, got a value that is not a URL/],
    [undefined, /http\(s\) URL, got nothing/],
  ])('still says what is wrong with the RPC URL %j', (rpcUrl, message) => {
    expect(() => parseChainConfig({ ...validEnv, VITE_RPC_URL: rpcUrl })).toThrow(message);
  });

  it('reports every missing or invalid value at once', () => {
    expect(() => parseChainConfig({})).toThrow(
      /^Invalid chain config:[\s\S]*VITE_CHAIN_ID[\s\S]*VITE_RPC_URL[\s\S]*VITE_CONTRACT_ADDRESS/,
    );
  });
});

describe('resolveChainEnv', () => {
  it('fills every unset value with the defaults', () => {
    expect(resolveChainEnv({}, anvilDefaults)).toEqual(anvilDefaults);
  });

  it('treats an empty value as unset', () => {
    expect(
      resolveChainEnv({ VITE_RPC_URL: '', VITE_CONTRACT_ADDRESS: '' }, anvilDefaults),
    ).toEqual(anvilDefaults);
  });

  it('keeps values that are set on the default chain', () => {
    const env = { VITE_CHAIN_ID: '31337', VITE_CONTRACT_ADDRESS: SEPOLIA_CONTRACT };

    expect(resolveChainEnv(env, anvilDefaults)).toEqual({
      ...anvilDefaults,
      VITE_CONTRACT_ADDRESS: SEPOLIA_CONTRACT,
    });
  });

  // Anvil's RPC URL and first-deploy address mean nothing on another chain:
  // on a public chain that address is often some unrelated contract.
  it('does not fill in defaults for another chain', () => {
    const env = { VITE_CHAIN_ID: '11155111' };

    expect(resolveChainEnv(env, anvilDefaults)).toEqual(env);
    expect(() => parseChainConfig(resolveChainEnv(env, anvilDefaults))).toThrow(
      /VITE_RPC_URL[\s\S]*VITE_CONTRACT_ADDRESS/,
    );
  });

  it('fills in nothing without defaults', () => {
    expect(resolveChainEnv({ VITE_CHAIN_ID: '' })).toEqual({
      VITE_CHAIN_ID: undefined,
      VITE_RPC_URL: undefined,
      VITE_CONTRACT_ADDRESS: undefined,
    });
  });
});

// What vite.config.ts feeds to the parser for each command and mode.
describe('selectChainEnv', () => {
  const sepoliaEnv = validEnv;

  it('falls back to the defaults on the dev server', () => {
    expect(selectChainEnv({ command: 'serve', mode: 'development' }, {}, anvilDefaults)).toEqual(
      anvilDefaults,
    );
  });

  it('keeps a full env on the dev server', () => {
    expect(
      selectChainEnv({ command: 'serve', mode: 'development' }, sepoliaEnv, anvilDefaults),
    ).toEqual(sepoliaEnv);
  });

  it('fills in nothing for a build without a chain id', () => {
    const env = selectChainEnv({ command: 'build', mode: 'production' }, {}, anvilDefaults);

    expect(() => parseChainConfig(env)).toThrow(/VITE_CHAIN_ID/);
  });

  it('fills in the rest for a build on the defaults’ chain', () => {
    expect(
      selectChainEnv({ command: 'build', mode: 'production' }, { VITE_CHAIN_ID: '31337' }, anvilDefaults),
    ).toEqual(anvilDefaults);
  });

  it('applies the build rule in test mode too', () => {
    const env = selectChainEnv({ command: 'build', mode: 'test' }, {}, anvilDefaults);

    expect(() => parseChainConfig(env)).toThrow(/VITE_CHAIN_ID/);
  });

  it('matches the mode npm run build:local uses', () => {
    expect(packageJson.scripts['build:local']).toContain(`--mode ${LOCAL_BUILD_MODE}`);
  });

  // build:local must build for Anvil even if a local env file names another
  // chain or points somewhere else.
  it.each([
    ['a full Sepolia env', sepoliaEnv],
    ['a stray RPC URL', { VITE_RPC_URL: 'https://rpc.example' }],
    ['nothing', {}],
  ])('ignores %s in mode anvil', (_label, loaded) => {
    expect(selectChainEnv({ command: 'build', mode: 'anvil' }, loaded, anvilDefaults)).toEqual(
      anvilDefaults,
    );
  });
});

describe('chainConfig', () => {
  // vite.config.ts fills in the Anvil defaults and ignores .env files in
  // test mode, so this is what `npm run dev` uses without a .env.
  it('defaults to the first contract deployed on a fresh Anvil node', () => {
    expect(chainConfig.chainId).toBe(anvil.id);
    expect(chainConfig.rpcUrl).toBe('http://127.0.0.1:8545');
    expect(chainConfig.contractAddress).toBe(ANVIL_FIRST_DEPLOY);
    expect(chainConfig.chain.name).toBe(anvil.name);
  });
});
