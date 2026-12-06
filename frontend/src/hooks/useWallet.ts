import { useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import { connectWallet } from "../blockchain/contractFunctions";
import { getConnectNotice, type WalletNotice } from "../blockchain/errors";
import { hasWallet } from "../blockchain/viem";

export function useWallet() {
  const [address, setAddress] = useState<Address>();
  const [connecting, setConnecting] = useState(false);
  // What the last restore or connect attempt has to tell the user, if anything.
  const [notice, setNotice] = useState<WalletNotice>();

  // Set once the user connects or switches accounts: a slower restore then
  // has nothing to add and must not overwrite it.
  const userActed = useRef(false);

  useEffect(() => {
    const provider = window.ethereum;
    if (!provider) return;
    let ignore = false;

    // Restore an account the user already authorised, without prompting.
    provider
      .request({ method: "eth_accounts" })
      .then((accounts) => {
        if (ignore || userActed.current) return;
        setAddress(accounts[0]);
      })
      .catch((error: unknown) => {
        console.error("Could not restore the wallet account", error);
        if (ignore || userActed.current) return;
        setNotice({
          tone: "error",
          text: "Couldn't check your wallet for a connected account. Try connecting again.",
        });
      });

    const handleAccountsChanged = (accounts: Address[]) => {
      userActed.current = true;
      setAddress(accounts[0]);
      // Connected from the wallet itself: an earlier failure no longer applies.
      if (accounts[0]) setNotice(undefined);
    };
    provider.on("accountsChanged", handleAccountsChanged);
    return () => {
      ignore = true;
      provider.removeListener("accountsChanged", handleAccountsChanged);
    };
  }, []);

  // Never throws: every outcome ends up in `address` or `notice`, and
  // `connecting` is always reset so the button is usable again.
  async function connect() {
    if (!hasWallet()) {
      setNotice({
        tone: "info",
        text: "No wallet extension found. Install MetaMask, then try again.",
      });
      return;
    }
    userActed.current = true;
    setNotice(undefined);
    setConnecting(true);
    try {
      setAddress(await connectWallet());
    } catch (error) {
      const next = getConnectNotice(error);
      // A rejected prompt is the user's choice, not a failure worth logging.
      if (next.tone === "error") console.error("Wallet connect failed", error);
      setNotice(next);
    } finally {
      setConnecting(false);
    }
  }

  return { address, connecting, notice, connect };
}
