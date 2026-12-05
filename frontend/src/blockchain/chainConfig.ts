import { parseChainConfig } from './config';

// The deployment this app talks to. vite.config.ts already validated these
// values when it started the dev server or built the app; this parses them
// again so the rest of src/ gets typed, normalized values.
// Only the three checked keys, so nothing unchecked is read from the env.
export const chainConfig = parseChainConfig({
  VITE_CHAIN_ID: import.meta.env.VITE_CHAIN_ID,
  VITE_RPC_URL: import.meta.env.VITE_RPC_URL,
  VITE_CONTRACT_ADDRESS: import.meta.env.VITE_CONTRACT_ADDRESS,
});
