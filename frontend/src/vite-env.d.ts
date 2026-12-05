/// <reference types="vite/client" />

import type { EIP1193Provider } from "viem";

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }

  // Deployment settings, validated by src/blockchain/config.ts. Inside
  // `declare global` because this file is a module (it imports a type).
  interface ImportMetaEnv {
    readonly VITE_CHAIN_ID?: string;
    readonly VITE_RPC_URL?: string;
    readonly VITE_CONTRACT_ADDRESS?: string;
  }
}
