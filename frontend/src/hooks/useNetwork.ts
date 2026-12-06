import { useEffect, useRef, useState } from "react";
import { chainConfig } from "../blockchain/chainConfig";
import { getSwitchNotice, type WalletNotice } from "../blockchain/errors";
import {
  parseChainId,
  readWalletChainId,
  switchToAppChain,
} from "../blockchain/network";

export type NetworkState = {
  // The wallet's chain; undefined until it answers, or without a wallet.
  chainId?: number;
  // Only true when the wallet's chain is known and isn't the app's.
  wrongChain: boolean;
  switching: boolean;
  // What the last switch attempt has to tell the user, if anything.
  notice?: WalletNotice;
  // Never throws: every outcome ends up in `chainId` or `notice`, and
  // `switching` is always reset so the button is usable again.
  switchNetwork: () => Promise<void>;
};

// Follows the wallet's network and offers to switch it to the app's chain
// (chainConfig). Reads need no wallet; only writes care about this.
export function useNetwork(): NetworkState {
  const [chainId, setChainId] = useState<number>();
  const [switching, setSwitching] = useState(false);
  const [notice, setNotice] = useState<WalletNotice>();

  // Set once the wallet reports a chain change: the first read, if slower,
  // is older news and must not overwrite it.
  const heard = useRef(false);
  // Read synchronously, so a double click can't open two prompts.
  const switchingNow = useRef(false);

  useEffect(() => {
    const provider = window.ethereum;
    if (!provider) return;
    let ignore = false;

    provider
      .request({ method: "eth_chainId" })
      .then((hex) => {
        if (ignore || heard.current) return;
        setChainId(parseChainId(hex));
      })
      .catch((error: unknown) => {
        // Unknown leaves writes enabled: viem still refuses a write on the
        // wrong chain, and its error is shown on the card.
        console.error("Could not read the wallet network", error);
      });

    const handleChainChanged = (hex: string) => {
      heard.current = true;
      setChainId(parseChainId(hex));
      // A new network: an earlier switch outcome no longer applies.
      setNotice(undefined);
    };
    provider.on("chainChanged", handleChainChanged);
    return () => {
      ignore = true;
      provider.removeListener("chainChanged", handleChainChanged);
    };
  }, []);

  async function switchNetwork() {
    if (switchingNow.current) return;
    switchingNow.current = true;
    setSwitching(true);
    setNotice(undefined);
    try {
      await switchToAppChain();
    } catch (error) {
      const next = getSwitchNotice(error, chainConfig.chain.name);
      // A cancelled prompt is the user's choice, not a failure worth logging.
      if (next.tone === "error") console.error("Network switch failed", error);
      setNotice(next);
      return;
    } finally {
      switchingNow.current = false;
      setSwitching(false);
    }
    // Switched. Read it back rather than assume it: not every wallet emits
    // chainChanged reliably.
    try {
      const current = await readWalletChainId();
      heard.current = true;
      setChainId(current);
    } catch (error) {
      // chainChanged still updates it; the switch itself went through.
      console.error("Could not read the wallet network after switching", error);
    }
  }

  const wrongChain = chainId !== undefined && chainId !== chainConfig.chainId;
  return { chainId, wrongChain, switching, notice, switchNetwork };
}
