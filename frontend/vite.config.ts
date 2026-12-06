/// <reference types="vitest/config" />
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { parseChainConfig, selectChainEnv } from './src/blockchain/config.ts'

// The deployment a local Anvil node gives you: chain 31337 and its first
// deployed contract. Kept here rather than in src/ so src/ holds no address.
const anvilDefaults = {
  VITE_CHAIN_ID: '31337',
  VITE_RPC_URL: 'http://127.0.0.1:8545',
  VITE_CONTRACT_ADDRESS: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
}

// Writes which modules ended up in which chunk, for scripts/check-bundle.mjs
// (the size budget, and the rule that 3D code stays out of the first load).
// Kept out of dist/: nothing in it is for visitors. Paths are relative to
// the project, so the report never holds a path from this machine.
function bundleReport(): Plugin {
  const root = import.meta.dirname
  const reportPath = join(root, 'node_modules', '.tmp', 'bundle-report.json')
  const moduleName = (id: string) =>
    (isAbsolute(id) ? relative(root, id) : id).replaceAll('\\', '/')
  return {
    name: 'scoresystem:bundle-report',
    apply: 'build',
    // A report left by an earlier build must never be read as this one's.
    buildStart() {
      rmSync(reportPath, { force: true })
    },
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle)
        .filter((output) => output.type === 'chunk')
        .map((output) => ({
          file: output.fileName,
          isEntry: output.isEntry,
          imports: output.imports,
          dynamicImports: output.dynamicImports,
          modules: output.moduleIds.map(moduleName),
        }))
      mkdirSync(dirname(reportPath), { recursive: true })
      writeFileSync(reportPath, JSON.stringify({ chunks }, null, 1))
    },
  }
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
    plugins: [react(), bundleReport()],
    build: {
      // Vite's own size warning is replaced by the budget in
      // perf-budget.json, which scripts/check-bundle.mjs enforces.
      chunkSizeWarningLimit: 1000,
    },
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
