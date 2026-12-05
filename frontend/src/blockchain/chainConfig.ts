import { parseChainConfig } from './config';

// The deployment this app talks to. vite.config.ts already validated these
// values when it started the dev server or built the app; this parses them
// again so the rest of src/ gets typed, normalized values.
export const chainConfig = parseChainConfig(import.meta.env);
