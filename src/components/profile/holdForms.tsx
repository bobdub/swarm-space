import { useState, type ReactNode } from "react";
import { useToast } from "@/hooks/use-toast";

export const PANEL = "rounded-md border border-border bg-muted/30 p-4 sm:p-6";
export const TITLE = "font-display uppercase tracking-[0.2em] text-foreground";

export const amountText = (n: number, ticker: string) => `${n.toLocaleString(undefined, { maximumFractionDigits: 6 })} ${ticker}`;

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1 text-sm text-foreground/80">
      <span>{label}</span>
      {children}
    </label>
  );
}

/** Runs one action at a time and says how it went. */
export function useHoldAction() {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<unknown>, done: string, detail?: string): Promise<boolean> => {
    setBusy(true);
    try {
      await action();
      toast({ title: done, description: detail });
      return true;
    } catch (err) {
      toast({ title: "That didn't work", description: (err as Error).message, variant: "destructive" });
      return false;
    } finally { setBusy(false); }
  };
  return { busy, run };
}

export const OFFLINE_NOTE = "Connect to a peer to use bounties and airdrops. Balances stay honest that way.";
