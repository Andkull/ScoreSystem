import { useEffect, useState } from "react";
import type { Address } from "viem";
import { connectWallet } from "../blockchain/contractFunctions";
import { getConnectNotice, type WalletNotice } from "../blockchain/errors";
import { hasWallet } from "../blockchain/viem";

export function useWallet() {
  const [address, setAddress] = useState<Address>();
  const [connecting, setConnecting] = useState(false);
  // What the last restore or connect attempt has to tell the user, if anything.
  const [notice, setNotice] = useState<WalletNotice>();

  useEffect(() => {
    const provider = window.ethereum;
    if (!provider) return;

    // Restore an account the user already authorised, without prompting.
    provider
      .request({ method: "eth_accounts" })
      .then((accounts) => setAddress(accounts[0]))
      .catch((error: unknown) => {
        console.error("Could not restore the wallet account", error);
        setNotice({
          tone: "error",
          text: "Couldn't check your wallet for a connected account. Try connecting again.",
        });
      });

    const handleAccountsChanged = (accounts: Address[]) => {
      setAddress(accounts[0]);
      // Connected from the wallet itself: an earlier failure no longer applies.
      if (accounts[0]) setNotice(undefined);
    };
    provider.on("accountsChanged", handleAccountsChanged);
    return () =>
      provider.removeListener("accountsChanged", handleAccountsChanged);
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
