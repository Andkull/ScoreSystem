/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// Which deployment the app talks to when no .env sets it: the first
// contract deployed on a fresh Anvil node. Kept here rather than in src/ so
// src/ holds no address; src/blockchain/config.ts validates the result.
const chainEnvDefaults = {
  VITE_CHAIN_ID: '31337',
  VITE_RPC_URL: 'http://127.0.0.1:8545',
  VITE_CONTRACT_ADDRESS: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Tests always run against the defaults, whatever a local .env says.
  const env = mode === 'test' ? {} : loadEnv(mode, process.cwd(), 'VITE_')

  return {
    plugins: [react()],
    define: Object.fromEntries(
      Object.entries(chainEnvDefaults).map(([key, fallback]) => [
        `import.meta.env.${key}`,
        // An empty value (VITE_RPC_URL=) counts as unset.
        JSON.stringify(env[key] || fallback),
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
