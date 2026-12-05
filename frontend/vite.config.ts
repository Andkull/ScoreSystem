/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { parseChainConfig, selectChainEnv } from './src/blockchain/config.ts'

// The deployment a local Anvil node gives you: chain 31337 and its first
// deployed contract. Kept here rather than in src/ so src/ holds no address.
const anvilDefaults = {
  VITE_CHAIN_ID: '31337',
  VITE_RPC_URL: 'http://127.0.0.1:8545',
  VITE_CONTRACT_ADDRESS: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
}

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  // Vitest always runs against the defaults, whatever a local .env says.
  // Keyed on Vitest itself, not on mode, so `vite build --mode test` still
  // gets the build rule below.
  const loaded =
    process.env.VITEST !== undefined ? {} : loadEnv(mode, import.meta.dirname, 'VITE_')

  // The dev server falls back to Anvil; a build must name its chain with
  // VITE_CHAIN_ID; `npm run build:local` (mode anvil) is always Anvil.
  // The rules, and their tests, are in src/blockchain/config.ts.
  const isBuild = command === 'build'
  const chainEnv = selectChainEnv({ command, mode }, loaded, anvilDefaults)

  // Fail here, at startup or build time, rather than in the browser.
  try {
    parseChainConfig(chainEnv)
  } catch (error) {
    const hint = isBuild
      ? '\nA build needs VITE_CHAIN_ID (or `npm run build:local` for a local Anvil build) and, on any other chain, VITE_RPC_URL and VITE_CONTRACT_ADDRESS. See .env.example.'
      : '\nSee .env.example.'
    throw new Error(`${(error as Error).message}${hint}`, { cause: error })
  }

  return {
    plugins: [react()],
    define: Object.fromEntries(
      Object.entries(chainEnv).map(([key, value]) => [
        `import.meta.env.${key}`,
        JSON.stringify(value),
      ]),
    ),
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      // Each test starts from fresh mocks: mockReset clears call history and
      // implementations (including vi.mock factory fns), restoreMocks puts
      // vi.spyOn targets such as console.error back.
      mockReset: true,
      restoreMocks: true,
    },
  }
})
