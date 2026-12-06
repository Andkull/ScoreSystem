import { createContext } from "react";

// Whether contract writes may be sent at all, e.g. not while the wallet is on
// the wrong network. useTransaction folds it into `canRun`, so every card is
// gated without knowing why. `reasonId` names the element that explains it,
// for the send buttons' aria-describedby.
export type WriteGate =
  | { blocked: false }
  | { blocked: true; reasonId: string };

// Open by default: a tree without a provider (most tests) can write.
export const WriteGateContext = createContext<WriteGate>({ blocked: false });

// The wrong-network banner's message (NetworkBanner).
export const WRONG_NETWORK_HINT_ID = "wrong-network-hint";
