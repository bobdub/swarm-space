import { useEffect, useState } from "react";
import { readScanLedger, type ScanLedger } from "@/lib/blockchain/swarmScan";

/** Blocks from peers arrive without an event, so the page also looks again. */
const REFRESH_MS = 10_000;

/** This device's ledger, kept current while the page is open. Null until it has loaded. */
export function useScanLedger(): { ledger: ScanLedger | null; failed: boolean } {
  const [state, setState] = useState<{ ledger: ScanLedger | null; failed: boolean }>({ ledger: null, failed: false });
  useEffect(() => {
    let gone = false;
    const refresh = () => {
      readScanLedger().then(
        (ledger) => { if (!gone) setState({ ledger, failed: false }); },
        (error) => {
          console.warn("[SwarmScan] Could not read the ledger:", error);
          if (!gone) setState((was) => ({ ...was, failed: true }));
        },
      );
    };
    refresh();
    const events = ["blockchain-transaction", "creator-token-updated", "creator-vault-update"];
    for (const name of events) window.addEventListener(name, refresh);
    const timer = window.setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);
    return () => {
      gone = true;
      for (const name of events) window.removeEventListener(name, refresh);
      window.clearInterval(timer);
    };
  }, []);
  return state;
}
