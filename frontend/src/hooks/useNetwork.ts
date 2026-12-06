import { useEffect, useRef, useState } from "react";
import { chainConfig } from "../blockchain/chainConfig";
import {
  getSwitchNotice,
  getSwitchUnconfirmedNotice,
  type WalletNotice,
} from "../blockchain/errors";
import {
  isChainId,
  parseChainId,
  readWalletChainId,
  switchToAppChain,
} from "../blockchain/network";

export type NetworkState = {
  // The wallet's chain; undefined until it answers, or without a wallet.
  chainId?: number;
  // The wallet is there but its chain couldn't be read. Neither the app's
  // nor known to be wrong: writes stay open (viem checks the chain on send).
  chainUnknown: boolean;
  // Only true when the wallet's chain is known and isn't the app's.
  wrongChain: boolean;
  // From the press until the chain has been read back after the switch.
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
  const [readFailed, setReadFailed] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [notice, setNotice] = useState<WalletNotice>();

  // Set once the wallet reports a chain change: the first read, if slower,
  // is older news and must not overwrite it.
  const heard = useRef(false);
  // Counts the chain changes heard, so a read started before one can tell
  // it is out of date.
  const changes = useRef(0);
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
        const id = parseChainId(hex);
        if (id === undefined) {
          console.warn("The wallet reported an unreadable network", hex);
          setReadFailed(true);
          return;
        }
        setChainId(id);
      })
      .catch((error: unknown) => {
        // Unknown leaves writes enabled: viem still refuses a write on the
        // wrong chain, and its error is shown on the card.
        console.error("Could not read the wallet network", error);
        if (!ignore && !heard.current) setReadFailed(true);
      });

    const handleChainChanged = (value: unknown) => {
      const id = parseChainId(value);
      // Keep the last known chain: clearing it would open the write gate.
      if (id === undefined) {
        console.warn("Ignored an unreadable network change from the wallet", value);
        return;
      }
      heard.current = true;
      changes.current += 1;
      setChainId(id);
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
    const changesBefore = changes.current;
    try {
      try {
        await switchToAppChain();
      } catch (error) {
        const next = getSwitchNotice(error, chainConfig.chain.name);
        // A cancelled prompt is the user's choice, not a failure worth logging.
        if (next.tone === "error") console.error("Network switch failed", error);
        setNotice(next);
        return;
      }
      // Approved. Read it back rather than assume it: not every wallet
      // switches, or emits chainChanged reliably.
      let current: number | undefined;
      try {
        const read = await readWalletChainId();
        if (isChainId(read)) current = read;
        else console.warn("The wallet reported an unreadable network after switching", read);
      } catch (error) {
        console.error("Could not read the wallet network after switching", error);
      }
      // A chainChanged heard meanwhile is newer than this read: it decides.
      if (changes.current !== changesBefore) return;
      if (current !== undefined) {
        heard.current = true;
        setChainId(current);
      }
      if (current !== chainConfig.chainId) {
        setNotice(getSwitchUnconfirmedNotice(chainConfig.chain.name));
      }
    } finally {
      switchingNow.current = false;
      setSwitching(false);
    }
  }

  const chainUnknown = readFailed && chainId === undefined;
  const wrongChain = chainId !== undefined && chainId !== chainConfig.chainId;
  return { chainId, chainUnknown, wrongChain, switching, notice, switchNetwork };
}
